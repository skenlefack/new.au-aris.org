package org.auibar.aris.mobile.data.remote.api

import android.util.Log
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.get
import io.ktor.client.request.parameter
import io.ktor.client.request.patch
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.contentType
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import org.auibar.aris.mobile.data.remote.dto.ConflictResolutionBody
import org.auibar.aris.mobile.data.remote.dto.CreateSubmissionBody
import org.auibar.aris.mobile.data.remote.dto.SafeApiResponse
import org.auibar.aris.mobile.data.remote.dto.SubmissionListItemDto
import org.auibar.aris.mobile.data.remote.dto.SubmissionUpdateBody
import javax.inject.Inject

private const val TAG = "SubmissionApi"

/** Outcome of POST /api/v1/collecte/submissions, mirroring what the web submit page handles. */
sealed class CreateSubmissionResult {
    /** 201 — saved (or already saved: same clientKey replayed). */
    data class Created(val serverId: String, val replayed: Boolean) : CreateSubmissionResult()

    /** 409 DUPLICATE_SUSPECTED — can be sent again with a reason (duplicateOverride). */
    data class DuplicateSuspected(val message: String, val candidates: JsonArray) : CreateSubmissionResult()

    /** 400/403/404 or 409 DUPLICATE_EXACT/BLOCKED — the server will refuse it again as is. */
    data class Refused(val statusCode: Int, val message: String, val code: String? = null) : CreateSubmissionResult()

    /** Network error, 401, 408, 429, 5xx — try again later. */
    data class Retry(val message: String) : CreateSubmissionResult()
}

class SubmissionApi @Inject constructor(
    private val client: HttpClient,
) {
    /**
     * Send one fiche the way the web does: same endpoint, a stable clientKey per fiche
     * (re-sending never creates a second fiche) and, for a justified probable duplicate, the reason.
     */
    suspend fun create(body: CreateSubmissionBody): CreateSubmissionResult {
        val response = try {
            client.post("/api/v1/collecte/submissions") {
                contentType(ContentType.Application.Json)
                setBody(body)
            }
        } catch (e: Exception) {
            return CreateSubmissionResult.Retry(e.message ?: "Network error")
        }
        val status = response.status.value
        val root = try {
            Json.parseToJsonElement(response.bodyAsText()) as? JsonObject
        } catch (_: Exception) {
            null
        }
        if (status in 200..299) {
            val data = root?.get("data") as? JsonObject
            val id = (data?.get("id") as? JsonPrimitive)?.content
                ?: return CreateSubmissionResult.Retry("Unexpected response (HTTP $status)")
            val replayed = ((root["meta"] as? JsonObject)?.get("replayed") as? JsonPrimitive)?.booleanOrNull ?: false
            return CreateSubmissionResult.Created(id, replayed)
        }

        val message = (root?.get("message") as? JsonPrimitive)?.content ?: "HTTP $status"
        if (status == 401 || status == 408 || status == 429 || status >= 500) {
            return CreateSubmissionResult.Retry(message)
        }
        if (status == 409) {
            val duplicate = root?.get("duplicate") as? JsonObject
            val code = (duplicate?.get("code") as? JsonPrimitive)?.content
            if (code == "DUPLICATE_SUSPECTED") {
                return CreateSubmissionResult.DuplicateSuspected(
                    message,
                    duplicate["candidates"] as? JsonArray ?: JsonArray(emptyList()),
                )
            }
            return CreateSubmissionResult.Refused(status, message, code)
        }
        // 400: the server lists the fields it refused, the agent needs them to fix the fiche
        val fieldErrors = (root?.get("errors") as? JsonArray).orEmpty().mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            val field = (o["field"] as? JsonPrimitive)?.content?.trimStart('/').orEmpty()
            val msg = (o["message"] as? JsonPrimitive)?.content ?: return@mapNotNull null
            if (field.isBlank()) msg else "$field: $msg"
        }
        val full = if (fieldErrors.isEmpty()) message else "$message — ${fieldErrors.joinToString("; ")}"
        return CreateSubmissionResult.Refused(status, full)
    }

    /** List submissions for a campaign with filters. */
    suspend fun listByCampaign(
        campaignId: String,
        status: String? = null,
        page: Int = 1,
        limit: Int = 20,
    ): SafeApiResponse<List<SubmissionListItemDto>> {
        return try {
            val response = client.get("/api/v1/collecte/submissions") {
                parameter("campaign", campaignId)
                status?.let { parameter("status", it) }
                parameter("page", page)
                parameter("limit", limit)
            }
            if (response.status.value !in 200..299) {
                Log.w(TAG, "List submissions -> HTTP ${response.status.value}")
                return SafeApiResponse(data = emptyList())
            }
            response.body()
        } catch (e: Exception) {
            Log.w(TAG, "List submissions failed: ${e.message}")
            SafeApiResponse(data = emptyList())
        }
    }

    /** Get a single submission by ID. */
    suspend fun getById(submissionId: String): SubmissionListItemDto? {
        return try {
            val response = client.get("/api/v1/collecte/submissions/$submissionId")
            if (response.status.value !in 200..299) return null
            val body: SafeApiResponse<SubmissionListItemDto> = response.body()
            body.data
        } catch (e: Exception) {
            Log.w(TAG, "Get submission failed: ${e.message}")
            null
        }
    }

    /**
     * Correct and resubmit a fiche (web edit page): PATCH /collecte/submissions/:id/data with the full data.
     * The server accepts it for the submitter when the fiche is RETURNED, REJECTED or SUBMITTED and puts it
     * back to SUBMITTED, so the validators see it again.
     */
    suspend fun updateData(submissionId: String, data: JsonObject): Result<Unit> {
        return try {
            val response = client.patch("/api/v1/collecte/submissions/$submissionId/data") {
                contentType(ContentType.Application.Json)
                setBody(SubmissionUpdateBody(data = data))
            }
            if (response.status.value in 200..299) return Result.success(Unit)
            val message = try {
                ((Json.parseToJsonElement(response.bodyAsText()) as? JsonObject)?.get("message") as? JsonPrimitive)?.content
            } catch (_: Exception) {
                null
            }
            Log.w(TAG, "Update data -> HTTP ${response.status.value}: $message")
            Result.failure(IllegalStateException(message ?: "HTTP ${response.status.value}"))
        } catch (e: Exception) {
            Log.w(TAG, "Update data failed: ${e.message}")
            Result.failure(e)
        }
    }

    /** Resolve a sync conflict. */
    suspend fun resolveConflict(
        submissionId: String,
        resolution: String,
        mergedData: kotlinx.serialization.json.JsonObject? = null,
    ): Boolean {
        return try {
            val response = client.patch("/api/v1/collecte/submissions/$submissionId/resolve-conflict") {
                contentType(ContentType.Application.Json)
                setBody(ConflictResolutionBody(resolution = resolution, mergedData = mergedData))
            }
            val ok = response.status.value in 200..299
            if (!ok) Log.w(TAG, "Resolve conflict -> HTTP ${response.status.value}")
            ok
        } catch (e: Exception) {
            Log.w(TAG, "Resolve conflict failed: ${e.message}")
            false
        }
    }

    /** List submissions in conflict status. */
    suspend fun listConflicts(page: Int = 1, limit: Int = 20): SafeApiResponse<List<SubmissionListItemDto>> {
        return try {
            val response = client.get("/api/v1/collecte/submissions/conflicts") {
                parameter("page", page)
                parameter("limit", limit)
            }
            if (response.status.value !in 200..299) return SafeApiResponse(data = emptyList())
            response.body()
        } catch (e: Exception) {
            Log.w(TAG, "List conflicts failed: ${e.message}")
            SafeApiResponse(data = emptyList())
        }
    }
}
