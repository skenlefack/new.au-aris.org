package org.auibar.aris.mobile.data.repository

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import org.auibar.aris.mobile.data.local.dao.GeoDao
import org.auibar.aris.mobile.data.remote.api.CampaignApi
import org.auibar.aris.mobile.data.remote.api.ReviewHistoryEntryDto
import org.auibar.aris.mobile.data.remote.api.ReviewScope
import org.auibar.aris.mobile.data.remote.api.ReviewSubmissionDto
import org.auibar.aris.mobile.data.remote.api.ValidationApi
import org.auibar.aris.mobile.ui.form.engine.FormSchemaParser
import org.auibar.aris.mobile.ui.form.model.FormFieldType
import org.auibar.aris.mobile.util.TokenManager
import javax.inject.Inject

/** A fiche answer ready to read: template label + human value (option label, place name…). */
data class ReviewField(val label: String, val value: String, val section: String?)

data class ReviewDetail(
    val submission: ReviewSubmissionDto,
    val fields: List<ReviewField>,
    val history: List<ReviewHistoryEntryDto>,
)

data class BulkResult(val succeeded: Int, val failed: List<String>)

/**
 * Validation as the web /workflow page does it. Decision rules mirror the web and the server:
 * - only a SUBMITTED fiche can be decided;
 * - only the roles PATCH /status accepts (submission.service.ts updateStatus) see the actions;
 * - nobody rejects or returns their own fiche; reject and return need a reason.
 */
class ValidationRepository @Inject constructor(
    private val validationApi: ValidationApi,
    private val campaignApi: CampaignApi,
    private val geoDao: GeoDao,
    private val tokenManager: TokenManager,
) {
    companion object {
        val DECISION_ROLES = setOf("SUPER_ADMIN", "CONTINENTAL_ADMIN", "REC_ADMIN", "NATIONAL_ADMIN", "DATA_STEWARD")
        const val SUBMITTED = "SUBMITTED"
    }

    val myUserId: String? get() = tokenManager.userId

    val canDecide: Boolean get() = tokenManager.userRole?.uppercase() in DECISION_ROLES

    fun canValidate(item: ReviewSubmissionDto): Boolean = canDecide && item.status == SUBMITTED

    fun canRejectOrReturn(item: ReviewSubmissionDto): Boolean =
        canValidate(item) && item.submittedBy != null && item.submittedBy != myUserId

    /** Web edit gate: own fiche, still SUBMITTED, or RETURNED/REJECTED; PATCH /data puts it back to SUBMITTED. */
    fun canCorrect(item: ReviewSubmissionDto): Boolean =
        item.submittedBy != null && item.submittedBy == myUserId &&
            item.status in setOf("SUBMITTED", "RETURNED", "REJECTED") && !item.campaignId.isNullOrBlank()

    suspend fun list(status: String, scope: ReviewScope, page: Int, limit: Int): Result<Pair<List<ReviewSubmissionDto>, Int>> =
        runCatching { validationApi.listSubmissions(status, scope, myUserId, page, limit) }

    suspend fun count(status: String, scope: ReviewScope): Int? =
        runCatching { validationApi.count(status, scope, myUserId) }.getOrNull()

    suspend fun validate(id: String): Result<Unit> = runCatching { validationApi.setStatus(id, "VALIDATED", null) }

    suspend fun reject(id: String, reason: String): Result<Unit> = decideWithReason(id, "REJECTED", reason)

    suspend fun returnForCorrection(id: String, reason: String): Result<Unit> = decideWithReason(id, "RETURNED", reason)

    private suspend fun decideWithReason(id: String, status: String, reason: String): Result<Unit> {
        if (reason.isBlank()) return Result.failure(IllegalArgumentException("A reason is required"))
        return runCatching { validationApi.setStatus(id, status, reason.trim()) }
    }

    /** Web bulk validate: one PATCH per fiche, counting what went through. */
    suspend fun validateAll(ids: List<String>): BulkResult {
        val failed = mutableListOf<String>()
        var ok = 0
        for (id in ids) {
            validationApi.runCatching { setStatus(id, "VALIDATED", null) }
                .onSuccess { ok++ }
                .onFailure { failed += "$id: ${it.message}" }
        }
        return BulkResult(ok, failed)
    }

    suspend fun detail(id: String): Result<ReviewDetail> = runCatching {
        val submission = validationApi.getSubmission(id)
        val history = runCatching { validationApi.reviewHistory(id) }.getOrDefault(emptyList())
        ReviewDetail(submission, readableFields(submission), history)
    }

    /** Same reading as the web review page: template order and labels, hidden fields skipped, extra keys last. */
    private suspend fun readableFields(s: ReviewSubmissionDto): List<ReviewField> {
        val data = s.data ?: return emptyList()
        val template = s.templateId?.let { campaignApi.getFormTemplate(it) }
        val fields = template?.let { runCatching { FormSchemaParser(tokenManager.language).parse(it.schema, it.uiSchema) }.getOrNull() }.orEmpty()
        val refLabels = mutableMapOf<String, Map<String, String>>()
        val shown = mutableSetOf<String>()
        val out = mutableListOf<ReviewField>()

        for (f in fields) {
            if (f.type == FormFieldType.HEADING || f.type == FormFieldType.INFO_BOX || f.type == FormFieldType.DIVIDER) continue
            val raw = data[f.key] ?: continue
            shown += f.key
            val value = when {
                f.type == FormFieldType.ADMIN_CASCADER -> adminLocation(raw)
                f.masterDataType != null -> {
                    val labels = refLabels.getOrPut(f.masterDataType) {
                        campaignApi.getRefDataForSelect(f.masterDataType).associate { it.id to it.displayLabel() }
                    }
                    plain(raw).split(",").joinToString(", ") { v -> labels[v.trim()] ?: v.trim() }
                }
                f.options.isNotEmpty() -> {
                    val labels = f.options.associate { it.value to it.label }
                    plain(raw).split(",").joinToString(", ") { v -> labels[v.trim()] ?: v.trim() }
                }
                else -> plain(raw)
            }
            if (value.isNotBlank()) out += ReviewField(f.label.ifBlank { f.key }, value, f.sectionName)
        }
        // Answers the template does not know (old versions, imports); __meta_* is web-internal
        data.filterKeys { it !in shown && !it.startsWith("__") }.forEach { (k, v) ->
            val value = plain(v)
            if (value.isNotBlank()) out += ReviewField(k, value, null)
        }
        return out
    }

    /** {level_0:"BI", level_1:uuid, ...} → "BI / Bujumbura / Mukaza" */
    private suspend fun adminLocation(raw: JsonElement): String {
        val obj = raw as? JsonObject ?: return plain(raw)
        return obj.keys.filter { it.startsWith("level_") }.sortedBy { it.removePrefix("level_").toIntOrNull() ?: 99 }
            .mapNotNull { key ->
                val v = (obj[key] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
                if (key == "level_0") v
                else geoDao.getById(v)?.name ?: campaignApi.getGeoUnit(v)?.displayLabel() ?: v
            }.joinToString(" / ")
    }

    private fun plain(el: JsonElement): String = when (el) {
        is JsonNull -> ""
        is JsonPrimitive -> el.content
        is JsonArray -> el.joinToString(", ") { plain(it) }
        is JsonObject -> {
            val lat = (el["lat"] ?: el["latitude"]) as? JsonPrimitive
            val lng = (el["lng"] ?: el["longitude"]) as? JsonPrimitive
            if (lat != null && lng != null) "${lat.content}, ${lng.content}"
            else el.entries.joinToString(", ") { (k, v) -> "$k: ${plain(v)}" }
        }
    }
}
