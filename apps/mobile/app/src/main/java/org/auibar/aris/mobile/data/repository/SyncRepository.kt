package org.auibar.aris.mobile.data.repository

import android.util.Log
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.auibar.aris.mobile.data.local.dao.SubmissionDao
import org.auibar.aris.mobile.data.local.entity.SubmissionEntity
import kotlinx.serialization.json.JsonPrimitive
import org.auibar.aris.mobile.data.remote.api.CreateSubmissionResult
import org.auibar.aris.mobile.data.remote.api.DriveApi
import org.auibar.aris.mobile.data.remote.api.SubmissionApi
import org.auibar.aris.mobile.data.remote.dto.CreateSubmissionBody
import org.auibar.aris.mobile.data.remote.dto.DuplicateOverride
import org.auibar.aris.mobile.ui.form.engine.FormDataEncoder
import org.auibar.aris.mobile.util.TokenManager
import java.io.File
import java.time.Instant
import javax.inject.Inject

/**
 * Sends queued fiches with POST /api/v1/collecte/submissions, exactly as the web does:
 * one request per fiche, a stable clientKey (a re-send never creates a copy), and the
 * duplicate dialog's reason when the agent confirmed a probable duplicate.
 */
class SyncRepository @Inject constructor(
    private val submissionApi: SubmissionApi,
    private val submissionDao: SubmissionDao,
    private val tokenManager: TokenManager,
    private val driveApi: DriveApi,
) {
    companion object {
        private const val TAG = "SyncRepository"
        private const val CLEANUP_DAYS = 30

        /**
         * Coming back online starts several workers at once (periodic + one per fiche saved offline):
         * one run at a time, or the same fiche and photos would be sent twice in parallel.
         */
        private val sending = Mutex()
    }

    /** Clean up old synced submissions (>30 days). Called from CacheRefreshWorker. */
    suspend fun cleanupOldSubmissions() {
        val cutoff = System.currentTimeMillis() - CLEANUP_DAYS.toLong() * 24 * 60 * 60 * 1000
        submissionDao.deleteSyncedOlderThan(cutoff)
    }

    suspend fun performSync(): Result<SyncResult> = sending.withLock { sendPending() }

    private suspend fun sendPending(): Result<SyncResult> {
        return try {
            var sent = 0
            var refused = 0
            var duplicates = 0

            for (entity in submissionDao.getPendingSync()) {
                val parsed = entity.toCreateBody() ?: run {
                    // The server would refuse it every time: keep it on the phone, marked failed.
                    submissionDao.updateSyncError(entity.id, "FAILED", "Local data is not a valid JSON object")
                    refused++
                    null
                } ?: continue

                // Photos taken offline go to the drive first; the fiche then carries the file objects
                val data = try {
                    uploadLocalFiles(entity.id, parsed.data)
                } catch (e: Exception) {
                    Log.w(TAG, "Photo upload stopped: ${e.message}")
                    return Result.failure(e)
                }
                val body = parsed.copy(data = data)

                when (val result = submissionApi.create(body)) {
                    is CreateSubmissionResult.Created -> {
                        submissionDao.markSent(entity.id, result.serverId, System.currentTimeMillis())
                        sent++
                    }
                    is CreateSubmissionResult.DuplicateSuspected -> {
                        submissionDao.markDuplicate(entity.id, result.message, result.candidates.toString())
                        duplicates++
                    }
                    is CreateSubmissionResult.Refused -> {
                        submissionDao.updateSyncError(entity.id, "FAILED", result.message)
                        refused++
                    }
                    is CreateSubmissionResult.Retry -> {
                        // Offline or server busy: the rest stays PENDING for the next run
                        Log.w(TAG, "Sending stopped: ${result.message}")
                        return Result.failure(IllegalStateException(result.message))
                    }
                }
            }

            tokenManager.lastSyncAt = System.currentTimeMillis()
            Result.success(SyncResult(accepted = sent, rejected = refused, duplicates = duplicates))
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Replaces each "local:<path>" answer by the uploaded file object (web FileUploadField shape) and saves
     * the result on the phone, so a later retry does not upload the same photo again.
     */
    private suspend fun uploadLocalFiles(submissionId: String, data: JsonObject): JsonObject {
        val local = data.filterValues { (it as? JsonPrimitive)?.content?.startsWith(FormDataEncoder.LOCAL_FILE_PREFIX) == true }
        if (local.isEmpty()) return data
        val updated = data.toMutableMap()
        val uploadedFiles = mutableListOf<File>()
        for ((key, value) in local) {
            val file = File((value as JsonPrimitive).content.removePrefix(FormDataEncoder.LOCAL_FILE_PREFIX))
            if (!file.exists()) {
                Log.w(TAG, "Photo of $key is gone from the phone, answer dropped")
                updated.remove(key)
                continue
            }
            updated[key] = driveApi.uploadFormFile(file, "image/jpeg", key)
            uploadedFiles += file
        }
        val result = JsonObject(updated)
        submissionDao.updateData(submissionId, result.toString())
        uploadedFiles.forEach { it.delete() }
        return result
    }

    private fun SubmissionEntity.toCreateBody(): CreateSubmissionBody? {
        val payload: JsonObject = try {
            Json.parseToJsonElement(data).jsonObject
        } catch (_: Exception) {
            return null
        }
        return CreateSubmissionBody(
            campaignId = campaignId,
            data = payload,
            clientKey = clientKey,
            deviceId = tokenManager.deviceId,
            gpsLat = gpsLat,
            gpsLng = gpsLng,
            gpsAccuracy = gpsAccuracy?.toDouble(),
            offlineCreatedAt = Instant.ofEpochMilli(offlineCreatedAt).toString(),
            duplicateOverride = duplicateReason?.takeIf { it.isNotBlank() }?.let { DuplicateOverride(it) },
        )
    }
}

data class SyncResult(
    val accepted: Int,
    val rejected: Int,
    /** Probable duplicates waiting for the agent's reason. */
    val duplicates: Int = 0,
)
