package org.auibar.aris.mobile.data.remote.api

import io.ktor.client.HttpClient
import io.ktor.client.request.get
import io.ktor.client.request.parameter
import io.ktor.client.request.patch
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.contentType
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.auibar.aris.mobile.data.remote.dto.resolveI18nName
import javax.inject.Inject

/**
 * Fiche review, on the same endpoints as the web /workflow page (services/collecte):
 * the queue is GET /collecte/submissions (status + scope + agent), a decision is
 * PATCH /collecte/submissions/:id/status. There are no validation levels on a fiche in production.
 */

/** A fiche row from GET /api/v1/collecte/submissions (enriched by the server). */
@Serializable
data class ReviewSubmissionDto(
    val id: String,
    val campaignId: String? = null,
    val templateId: String? = null,
    val campaignName: JsonElement? = null,
    val domain: String? = null,
    val status: String = "SUBMITTED",
    val submittedBy: String? = null,
    val submittedByName: String? = null,
    val submittedAt: String? = null,
    val createdAt: String? = null,
    val tenantName: String? = null,
    val data: JsonObject? = null,
    val version: Int = 1,
    /** SUSPECTED | JUSTIFIED | DISTINCT */
    val duplicateStatus: String? = null,
) {
    fun campaignLabel(locale: String): String = when (val n = campaignName) {
        null -> ""
        is JsonPrimitive -> resolveI18nName(n.content, locale)
        else -> resolveI18nName(n.toString(), locale)
    }
}

@Serializable
data class ReviewPageMeta(val total: Int = 0, val page: Int = 1, val limit: Int = 20)

@Serializable
private data class ReviewPage(val data: List<ReviewSubmissionDto> = emptyList(), val meta: ReviewPageMeta? = null)

@Serializable
private data class ReviewOne(val data: ReviewSubmissionDto? = null)

@Serializable
data class UpdateSubmissionStatusBody(
    /** VALIDATED | REJECTED | RETURNED */
    val status: String,
    val reason: String? = null,
)

/** One line of GET /collecte/submissions/:id/review-history (audit trail). */
@Serializable
data class ReviewHistoryEntryDto(
    val id: String = "",
    /** REQUEST_CORRECTION | CORRECT | RESUBMIT | VALIDATE | REJECT | RETURN */
    val action: String = "",
    val reason: String? = null,
    val at: String? = null,
    val actor: ReviewActorDto? = null,
)

@Serializable
data class ReviewActorDto(val id: String? = null, val role: String? = null, val name: String? = null)

@Serializable
private data class ReviewHistory(val data: List<ReviewHistoryEntryDto> = emptyList())

/** Fiche list scope, as the web All / My data / To review filter. */
enum class ReviewScope(val param: String) { ALL("all"), MINE("mine"), TO_REVIEW("toReview") }

class ValidationApiException(val statusCode: Int, message: String) : Exception(message)

class ValidationApi @Inject constructor(
    private val client: HttpClient,
) {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    /** GET /api/v1/collecte/submissions — newest first. Throws on error so the screen can say so. */
    suspend fun listSubmissions(
        status: String?,
        scope: ReviewScope,
        agentId: String?,
        page: Int = 1,
        limit: Int = 20,
        campaignId: String? = null,
    ): Pair<List<ReviewSubmissionDto>, Int> {
        val response = client.get("/api/v1/collecte/submissions") {
            parameter("page", page)
            parameter("limit", limit)
            status?.let { parameter("status", it) }
            parameter("scope", scope.param)
            agentId?.let { parameter("agent", it) }
            campaignId?.let { parameter("campaign", it) }
        }
        val body = json.decodeFromString<ReviewPage>(okText(response))
        return body.data to (body.meta?.total ?: body.data.size)
    }

    /** Tab badge: the web reads meta.total of the same query with limit=1. */
    suspend fun count(status: String, scope: ReviewScope, agentId: String?): Int =
        listSubmissions(status, scope, agentId, page = 1, limit = 1).second

    suspend fun getSubmission(id: String): ReviewSubmissionDto {
        val response = client.get("/api/v1/collecte/submissions/$id")
        return json.decodeFromString<ReviewOne>(okText(response)).data
            ?: throw ValidationApiException(404, "Fiche $id not found")
    }

    suspend fun reviewHistory(id: String): List<ReviewHistoryEntryDto> {
        val response = client.get("/api/v1/collecte/submissions/$id/review-history")
        return json.decodeFromString<ReviewHistory>(okText(response)).data
    }

    /** PATCH /api/v1/collecte/submissions/:id/status — the collector is notified by the server. */
    suspend fun setStatus(id: String, status: String, reason: String?) {
        val response = client.patch("/api/v1/collecte/submissions/$id/status") {
            contentType(ContentType.Application.Json)
            setBody(UpdateSubmissionStatusBody(status = status, reason = reason?.takeIf { it.isNotBlank() }?.take(500)))
        }
        okText(response)
    }

    private suspend fun okText(response: HttpResponse): String {
        val text = response.bodyAsText()
        if (response.status.value !in 200..299) {
            val message = try {
                (json.parseToJsonElement(text).jsonObject["message"] as? JsonPrimitive)?.content
            } catch (_: Exception) {
                null
            }
            throw ValidationApiException(response.status.value, message ?: "HTTP ${response.status.value}")
        }
        return text
    }
}
