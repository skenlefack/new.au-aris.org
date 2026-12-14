package org.auibar.aris.mobile.data.repository

import android.util.Log
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.json.Json
import org.auibar.aris.mobile.data.local.dao.KpiSnapshotDao
import org.auibar.aris.mobile.data.local.entity.KpiSnapshotEntity
import org.auibar.aris.mobile.data.remote.api.AnalyticsApi
import org.auibar.aris.mobile.data.remote.dto.MobileOverview
import org.auibar.aris.mobile.util.TokenManager
import javax.inject.Inject
import javax.inject.Singleton

/** The last home dashboard received, kept in Room so the screen opens with figures offline. */
data class CachedOverview(val overview: MobileOverview, val fetchedAt: Long)

@Singleton
class MobileOverviewRepository @Inject constructor(
    private val analyticsApi: AnalyticsApi,
    private val kpiSnapshotDao: KpiSnapshotDao,
    private val tokenManager: TokenManager,
    private val json: Json,
) {
    /** One snapshot per user: the "me" block is personal. */
    private fun snapshotId() = "mobile-overview:${tokenManager.userId.orEmpty()}"

    fun observe(): Flow<CachedOverview?> = kpiSnapshotDao.observeById(snapshotId()).map { entity ->
        entity?.chartsJson?.let { raw ->
            try {
                CachedOverview(json.decodeFromString(MobileOverview.serializer(), raw), entity.fetchedAt)
            } catch (e: Exception) {
                Log.w(TAG, "Cached overview unreadable: ${e.message}")
                null
            }
        }
    }

    /** Fetches the dashboard and stores it; the screen updates through [observe]. */
    suspend fun refresh(): Result<MobileOverview> = try {
        val overview = analyticsApi.getMobileOverview().data
            ?: error("Empty dashboard response")
        kpiSnapshotDao.upsert(
            KpiSnapshotEntity(
                id = snapshotId(),
                chartsJson = json.encodeToString(MobileOverview.serializer(), overview),
                fetchedAt = System.currentTimeMillis(),
            ),
        )
        Result.success(overview)
    } catch (e: Exception) {
        Log.w(TAG, "Overview refresh failed: ${e.message}")
        Result.failure(e)
    }

    private companion object {
        const val TAG = "MobileOverviewRepo"
    }
}
