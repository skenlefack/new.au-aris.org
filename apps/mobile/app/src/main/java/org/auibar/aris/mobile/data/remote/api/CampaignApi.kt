package org.auibar.aris.mobile.data.remote.api

import android.util.Log
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.get
import io.ktor.client.request.parameter
import io.ktor.client.statement.bodyAsText
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.auibar.aris.mobile.data.remote.dto.ApiResponse
import org.auibar.aris.mobile.data.remote.dto.CampaignDetailDto
import org.auibar.aris.mobile.data.remote.dto.CampaignDto
import org.auibar.aris.mobile.data.remote.dto.FormTemplateDto
import org.auibar.aris.mobile.data.remote.dto.FormTemplateSummaryDto
import org.auibar.aris.mobile.data.remote.dto.SafeApiResponse
import org.auibar.aris.mobile.data.remote.dto.TemplateInfoDto
import org.auibar.aris.mobile.ui.form.engine.AdminLevelConfig
import javax.inject.Inject

private const val TAG = "CampaignApi"

/** DTO for template API — schema/uiSchema are JSON objects, not strings. */
@Serializable
private data class RawFormTemplateDto(
    val id: String,
    val name: String = "",
    val domain: String = "",
    val schema: JsonElement? = null,
    val uiSchema: JsonElement? = null,
    val version: Int = 1,
) {
    fun toFormTemplateDto(): FormTemplateDto = FormTemplateDto(
        id = id, name = name, domain = domain,
        schema = schema?.toString() ?: "{}",
        uiSchema = uiSchema?.toString() ?: "{}",
        version = version,
    )
}

/**
 * DTO for /api/v1/workflow/campaigns — name/description are JSON objects {en, fr, ...}
 * Unlike /collecte/campaigns which returns name as plain String.
 */
@Serializable
private data class WorkflowCampaignDto(
    val id: String,
    val code: String? = null,
    val name: JsonElement? = null,
    val description: JsonElement? = null,
    val domain: String? = null,
    val status: String = "",
    val startDate: String? = null,
    val endDate: String? = null,
    val targetSubmissions: Int? = null,
    val tenantId: String? = null,
    val ownerId: String? = null,
    val formTemplateId: String? = null,
    val formTemplateIds: List<String> = emptyList(),
    val targetCountries: JsonElement? = null,
    val targets: List<org.auibar.aris.mobile.data.remote.dto.TargetDto>? = null,
    val progress: org.auibar.aris.mobile.data.remote.dto.CampaignProgressDto? = null,
    val updatedAt: String? = null,
) {
    /** Forms of the campaign, primary first (same order as the web campaign page). */
    fun templateIdList(): List<String> =
        (listOfNotNull(formTemplateId) + formTemplateIds).filter { it.isNotBlank() }.distinct()

    fun targetCountryList(): List<String> =
        (targetCountries as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.content } ?: emptyList()

    /** Extract localized name, preferring EN then FR. */
    fun nameString(): String {
        if (name == null) return code ?: ""
        return when (name) {
            is JsonPrimitive -> name.content
            else -> try {
                val obj = name.jsonObject
                obj["en"]?.jsonPrimitive?.content
                    ?: obj["fr"]?.jsonPrimitive?.content
                    ?: obj.values.firstOrNull()?.jsonPrimitive?.content
                    ?: code ?: ""
            } catch (_: Exception) { code ?: "" }
        }
    }

    fun descriptionString(): String? {
        if (description == null) return null
        return when (description) {
            is JsonPrimitive -> description.content
            else -> try {
                val obj = description.jsonObject
                obj["en"]?.jsonPrimitive?.content ?: obj["fr"]?.jsonPrimitive?.content
            } catch (_: Exception) { null }
        }
    }

    fun toCampaignDto(): CampaignDto = CampaignDto(
        id = id,
        tenantId = tenantId ?: ownerId ?: "",
        name = nameString(),
        domain = domain ?: "",
        templateId = templateIdList().firstOrNull() ?: "",
        templateIds = templateIdList(),
        targetCountries = targetCountryList(),
        startDate = startDate ?: "",
        endDate = endDate ?: "",
        status = status,
        description = descriptionString(),
        targetSubmissions = targetSubmissions,
        targets = targets,
        updatedAt = updatedAt,
    )

    fun toDetailDto(): CampaignDetailDto = CampaignDetailDto(
        id = id,
        tenantId = tenantId ?: ownerId ?: "",
        name = nameString(),
        domain = domain ?: "",
        templateId = templateIdList().firstOrNull(),
        templateIds = templateIdList(),
        targetCountries = targetCountryList(),
        startDate = startDate ?: "",
        endDate = endDate ?: "",
        status = status,
        description = descriptionString(),
        targetSubmissions = targetSubmissions,
        targets = targets,
        progress = progress,
    )
}

class CampaignApi @Inject constructor(
    private val client: HttpClient,
) {
    companion object {
        /** Server MAX_LIMIT for /workflow/campaigns. */
        private const val PAGE_SIZE = 100
    }

    /**
     * Active collection campaigns visible to the user — the list the web /collecte page shows
     * (GET /api/v1/workflow/campaigns, table collection_campaigns). Throws on HTTP/network error
     * so callers never mistake an outage for "no campaigns".
     */
    suspend fun getActiveCampaigns(): List<CampaignDto> {
        val all = mutableListOf<CampaignDto>()
        var page = 1
        while (true) {
            val response = client.get("/api/v1/workflow/campaigns") {
                parameter("status", "ACTIVE")
                parameter("page", page)
                parameter("limit", PAGE_SIZE)
            }
            if (response.status.value !in 200..299) {
                throw IllegalStateException("Campaign list → HTTP ${response.status.value}")
            }
            val body: SafeApiResponse<List<WorkflowCampaignDto>> = response.body()
            val items = body.data.orEmpty()
            all += items.map { it.toCampaignDto() }
            val total = body.meta?.total ?: all.size
            if (items.size < PAGE_SIZE || all.size >= total) break
            page++
        }
        return all
    }

    /** Safe variant: empty list on error. */
    suspend fun getActiveCampaignsSafe(): List<CampaignDto> {
        return try {
            getActiveCampaigns()
        } catch (e: Exception) {
            Log.w(TAG, "getActiveCampaignsSafe failed: ${e.message}")
            emptyList()
        }
    }

    /**
     * Get ALL campaigns for a domain (all statuses). Safe parsing.
     * Uses /api/v1/workflow/campaigns (same as web PlanningsSection)
     * with domain param in underscore format (animal_health, not animal-health).
     */
    suspend fun getAllCampaignsByDomain(domainCode: String): List<CampaignDto> {
        // Web uses underscores: animal-health → animal_health
        val underscoreDomain = domainCode.replace("-", "_")

        // Primary: workflow/campaigns (what web uses — has ALL statuses)
        val fromWorkflow = fetchCampaignsSafe("/api/v1/workflow/campaigns", "domain", underscoreDomain)
        if (fromWorkflow.isNotEmpty()) {
            Log.d(TAG, "Campaigns for $domainCode: ${fromWorkflow.size} from workflow (domain=$underscoreDomain)")
            return fromWorkflow
        }

        // Fallback: collecte/campaigns with both param styles
        val fromCollecte = fetchCampaignsSafe("/api/v1/collecte/campaigns", "domainCode", domainCode)
        val fromLegacy = fetchCampaignsSafe("/api/v1/collecte/campaigns", "domain", domainCode)
        val merged = (fromCollecte + fromLegacy).distinctBy { it.id }
        Log.d(TAG, "Campaigns for $domainCode: ${fromCollecte.size} collecte + ${fromLegacy.size} legacy = ${merged.size} merged")
        return merged
    }

    /** Get campaigns filtered by sub-domain code. */
    suspend fun getCampaignsBySubDomain(domainCode: String, subDomainCode: String): List<CampaignDto> {
        val underscoreDomain = domainCode.replace("-", "_")
        // Try workflow first (has all statuses)
        val fromWorkflow = fetchCampaignsSafeWithSub("/api/v1/workflow/campaigns", underscoreDomain, subDomainCode)
        if (fromWorkflow.isNotEmpty()) {
            Log.d(TAG, "SubDomain campaigns: ${fromWorkflow.size} from workflow ($underscoreDomain/$subDomainCode)")
            return fromWorkflow
        }
        // Fallback collecte
        val fromCollecte = fetchCampaignsSafeWithSub("/api/v1/collecte/campaigns", domainCode, subDomainCode)
        Log.d(TAG, "SubDomain campaigns: ${fromCollecte.size} from collecte ($domainCode/$subDomainCode)")
        return fromCollecte
    }

    private suspend fun fetchCampaignsSafeWithSub(endpoint: String, domain: String, subDomainCode: String): List<CampaignDto> {
        return try {
            val response = client.get(endpoint) {
                parameter("domain", domain)
                parameter("subDomainCode", subDomainCode)
                parameter("limit", 50)
            }
            if (response.status.value !in 200..299) return emptyList()
            if (endpoint.contains("/workflow/")) {
                val body: SafeApiResponse<List<WorkflowCampaignDto>> = response.body()
                (body.data ?: emptyList()).map { it.toCampaignDto() }
            } else {
                val body: SafeApiResponse<List<CampaignDto>> = response.body()
                body.data ?: emptyList()
            }
        } catch (e: Exception) {
            Log.w(TAG, "fetchSubDomain $endpoint failed: ${e.message}")
            emptyList()
        }
    }

    private suspend fun fetchCampaignsSafe(endpoint: String, paramName: String, value: String): List<CampaignDto> {
        return try {
            val response = client.get(endpoint) {
                parameter(paramName, value)
                parameter("limit", 50)
            }
            if (response.status.value !in 200..299) {
                Log.w(TAG, "fetchCampaigns $endpoint?$paramName=$value → HTTP ${response.status.value}")
                return emptyList()
            }

            if (endpoint.contains("/workflow/")) {
                // Workflow endpoint returns name as JSON object {en, fr}
                val body: SafeApiResponse<List<WorkflowCampaignDto>> = response.body()
                val result = (body.data ?: emptyList()).map { it.toCampaignDto() }
                Log.d(TAG, "fetchWorkflow $paramName=$value → ${result.size} campaigns")
                result
            } else {
                // Collecte endpoint returns name as plain String
                val body: SafeApiResponse<List<CampaignDto>> = response.body()
                body.data ?: emptyList()
            }
        } catch (e: Exception) {
            Log.w(TAG, "fetchCampaigns $endpoint?$paramName=$value failed: ${e.message}")
            Log.w(TAG, "JSON input: ...${e.message?.takeLast(80)}...")
            emptyList()
        }
    }

    /** Campaign detail as the web campaign page loads it (GET /api/v1/workflow/campaigns/:id). */
    suspend fun getCampaignDetail(campaignId: String): CampaignDetailDto {
        val response = client.get("/api/v1/workflow/campaigns/$campaignId")
        if (response.status.value !in 200..299) {
            throw IllegalStateException("Campaign $campaignId → HTTP ${response.status.value}")
        }
        val body: SafeApiResponse<WorkflowCampaignDto> = response.body()
        return body.data?.toDetailDto() ?: throw IllegalStateException("Campaign $campaignId: empty response")
    }

    /** Safe campaign detail: null on error. */
    suspend fun getCampaignDetailSafe(campaignId: String): CampaignDetailDto? {
        return try {
            getCampaignDetail(campaignId)
        } catch (e: Exception) {
            Log.w(TAG, "getCampaignDetailSafe $campaignId failed: ${e.message}")
            null
        }
    }

    suspend fun getFormTemplate(templateId: String): FormTemplateDto? {
        if (templateId.isBlank()) return null
        return try {
            val response = client.get("/api/v1/form-builder/templates/$templateId")
            if (response.status.value !in 200..299) {
                Log.w(TAG, "getFormTemplate $templateId → HTTP ${response.status.value}")
                return null
            }
            // schema/uiSchema come as JSON objects from API, not strings
            val body: SafeApiResponse<RawFormTemplateDto> = response.body()
            val raw = body.data ?: return null
            Log.d(TAG, "getFormTemplate OK: ${raw.name} (schema ${raw.schema?.toString()?.take(50)}...)")
            raw.toFormTemplateDto()
        } catch (e: Exception) {
            Log.w(TAG, "getFormTemplate $templateId failed: ${e.message}")
            null
        }
    }

    /**
     * Fetch effective form (base + extension fields) for a campaign + tenant.
     * Falls back to null if no extension exists or API fails.
     */
    suspend fun getEffectiveForm(campaignId: String, baseFormId: String, tenantId: String): FormTemplateDto? {
        if (campaignId.isBlank() || baseFormId.isBlank() || tenantId.isBlank()) return null
        return try {
            val response = client.get("/api/v1/form-builder/campaigns/$campaignId/forms/$baseFormId/effective") {
                parameter("tenantId", tenantId)
            }
            if (response.status.value !in 200..299) {
                Log.d(TAG, "getEffectiveForm → HTTP ${response.status.value} (no extension)")
                return null
            }
            val body: SafeApiResponse<RawFormTemplateDto> = response.body()
            body.data?.toFormTemplateDto()
        } catch (e: Exception) {
            Log.d(TAG, "getEffectiveForm failed (fallback to base): ${e.message}")
            null
        }
    }

    suspend fun getFormTemplateInfo(templateId: String): TemplateInfoDto? {
        if (templateId.isBlank()) return null
        return try {
            val response = client.get("/api/v1/form-builder/templates/$templateId")
            if (response.status.value !in 200..299) return null
            val body: SafeApiResponse<TemplateInfoDto> = response.body()
            body.data
        } catch (e: Exception) {
            Log.w(TAG, "getFormTemplateInfo $templateId failed: ${e.message}")
            null
        }
    }

    /** List published form templates for a domain. Safe parsing. */
    suspend fun getPublishedTemplatesSafe(domain: String): List<FormTemplateSummaryDto> {
        return try {
            val response = client.get("/api/v1/form-builder/templates") {
                parameter("domain", domain)
                parameter("status", "PUBLISHED")
                parameter("limit", 20)
            }
            if (response.status.value !in 200..299) return emptyList()
            val body: SafeApiResponse<List<FormTemplateSummaryDto>> = response.body()
            body.data ?: emptyList()
        } catch (e: Exception) {
            Log.w(TAG, "Failed to fetch templates for $domain: ${e.message}")
            emptyList()
        }
    }

    /** List sub-domains for a domain code. Safe parsing. */
    suspend fun getSubDomains(domainCode: String): List<org.auibar.aris.mobile.data.remote.dto.SubDomainDto> {
        return try {
            val response = client.get("/api/v1/credential/domains/$domainCode/sub-domains")
            if (response.status.value !in 200..299) {
                Log.w(TAG, "Sub-domains API returned ${response.status.value} for $domainCode")
                return emptyList()
            }
            val body: SafeApiResponse<List<org.auibar.aris.mobile.data.remote.dto.SubDomainDto>> = response.body()
            body.data ?: emptyList()
        } catch (e: Exception) {
            Log.w(TAG, "Failed to fetch sub-domains for $domainCode: ${e.message}")
            emptyList()
        }
    }

    /** Load geo units (countries, admin1, admin2) from master-data API. */
    suspend fun getGeoUnits(level: String?, parentId: String?): List<RefDataSelectItem> {
        return try {
            val response = client.get("/api/v1/master-data/geo") {
                if (level != null) parameter("level", level)
                if (parentId != null) parameter("parentId", parentId)
                parameter("limit", 300)
            }
            if (response.status.value !in 200..299) {
                Log.w(TAG, "Geo API → HTTP ${response.status.value}")
                return emptyList()
            }
            val body: SafeApiResponse<List<RefDataSelectItem>> = response.body()
            body.data ?: emptyList()
        } catch (e: Exception) {
            Log.w(TAG, "Geo API failed: ${e.message}")
            emptyList()
        }
    }

    /** One geo unit by id (GET /api/v1/master-data/geo/:id), as the web review page resolves admin levels. */
    suspend fun getGeoUnit(id: String): RefDataSelectItem? {
        return try {
            val response = client.get("/api/v1/master-data/geo/$id")
            if (response.status.value !in 200..299) return null
            val body: SafeApiResponse<RefDataSelectItem> = response.body()
            body.data
        } catch (e: Exception) {
            Log.w(TAG, "Geo unit $id failed: ${e.message}")
            null
        }
    }

    /** Active children of a geo unit; null when the request failed (offline, HTTP error). */
    suspend fun getGeoChildren(parentId: String): List<RefDataSelectItem>? {
        return try {
            val response = client.get("/api/v1/master-data/geo") {
                parameter("parentId", parentId)
                parameter("limit", 500)
            }
            if (response.status.value !in 200..299) {
                Log.w(TAG, "Geo children API → HTTP ${response.status.value}")
                return null
            }
            val body: SafeApiResponse<List<RefDataSelectItem>> = response.body()
            body.data ?: emptyList()
        } catch (e: Exception) {
            Log.w(TAG, "Geo children API failed: ${e.message}")
            null
        }
    }

    /**
     * Admin levels configured for a country in Settings > Countries (tenant service, by ISO code).
     * Returns null when the request failed, an empty list when the country has no configuration.
     */
    suspend fun getAdminLevels(countryCode: String): List<AdminLevelConfig>? {
        return try {
            val response = client.get("/api/v1/settings/countries/$countryCode/admin-levels")
            if (response.status.value !in 200..299) {
                Log.w(TAG, "Admin levels API → HTTP ${response.status.value}")
                return null
            }
            val root = Json.parseToJsonElement(response.bodyAsText()).jsonObject
            val data = root["data"] as? JsonArray ?: return emptyList()
            data.mapNotNull { el ->
                val o = el as? JsonObject ?: return@mapNotNull null
                val level = o["level"]?.jsonPrimitive?.content?.toIntOrNull() ?: return@mapNotNull null
                val names = (o["name"] as? JsonObject)
                    ?.mapNotNull { (lang, v) -> (v as? JsonPrimitive)?.content?.let { lang to it } }
                    ?.toMap() ?: emptyMap()
                val isActive = o["isActive"]?.jsonPrimitive?.content?.toBooleanStrictOrNull() ?: true
                AdminLevelConfig(level = level, names = names, isActive = isActive)
            }.sortedBy { it.level }
        } catch (e: Exception) {
            Log.w(TAG, "Admin levels API failed: ${e.message}")
            null
        }
    }

    /**
     * ISO codes of the member-state tenants the user can see. The tenant service already scopes
     * /tenants: a REC user gets the REC and its countries, a country user only their country.
     * Returns null when the request failed.
     */
    suspend fun getTenantCountryCodes(): List<String>? {
        return try {
            val response = client.get("/api/v1/tenants") { parameter("limit", 100) }
            if (response.status.value !in 200..299) {
                Log.w(TAG, "Tenants API → HTTP ${response.status.value}")
                return null
            }
            val root = Json.parseToJsonElement(response.bodyAsText()).jsonObject
            val data = root["data"] as? JsonArray ?: return emptyList()
            data.mapNotNull { el ->
                val o = el as? JsonObject ?: return@mapNotNull null
                if (o["level"]?.jsonPrimitive?.content != "MEMBER_STATE") return@mapNotNull null
                val cc = (o["countryCode"] as? JsonPrimitive)?.content?.takeIf { it.length == 2 && it != "null" }
                    ?: o["code"]?.jsonPrimitive?.content?.takeIf { it.length == 2 }
                cc?.uppercase()
            }.distinct()
        } catch (e: Exception) {
            Log.w(TAG, "Tenants API failed: ${e.message}")
            null
        }
    }

    /** Load reference data options for form select fields via /ref/{type}/for-select. */
    suspend fun getRefDataForSelect(type: String): List<RefDataSelectItem> {
        return try {
            val response = client.get("/api/v1/master-data/ref/$type/for-select")
            if (response.status.value !in 200..299) {
                Log.w(TAG, "Ref data $type → HTTP ${response.status.value}")
                return emptyList()
            }
            val body: SafeApiResponse<List<RefDataSelectItem>> = response.body()
            body.data ?: emptyList()
        } catch (e: Exception) {
            Log.w(TAG, "Ref data $type failed: ${e.message}")
            emptyList()
        }
    }
}

@Serializable
data class RefDataSelectItem(
    val id: String,
    val code: String? = null,
    val label: JsonElement? = null,
    val labelEn: String? = null,
    val labelFr: String? = null,
    val name: JsonElement? = null,
    val commonName: String? = null,
    val scientificName: String? = null,
) {
    fun displayLabel(): String {
        return labelEn
            ?: extractLocalized(label)
            ?: commonName?.let { "$it${scientificName?.let { s -> " ($s)" } ?: ""}" }
            ?: extractLocalized(name)
            ?: code
            ?: id
    }

    private fun extractLocalized(el: JsonElement?): String? {
        if (el == null) return null
        return when (el) {
            is JsonPrimitive -> el.content
            else -> try {
                val obj = el.jsonObject
                obj["en"]?.jsonPrimitive?.content
                    ?: obj["fr"]?.jsonPrimitive?.content
                    ?: obj.values.firstOrNull()?.jsonPrimitive?.content
            } catch (_: Exception) { el.toString() }
        }
    }
}
