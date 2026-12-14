package org.auibar.aris.mobile.data.cache

import android.util.Log
import kotlinx.coroutines.withTimeoutOrNull
import org.auibar.aris.mobile.data.local.dao.RefDataCacheDao
import org.auibar.aris.mobile.data.local.entity.RefDataCacheEntity
import org.auibar.aris.mobile.data.remote.api.CampaignApi
import org.auibar.aris.mobile.util.TokenManager

/**
 * Countries the user may select in a form, from their tenant (same rule as the web):
 * continental → every country, REC → its member countries, country → that country only.
 * Kept in the ref data cache so the restriction also applies offline.
 */
object CountryScopeStore {
    private const val TAG = "CountryScopeStore"
    private const val CACHE_TYPE = "tenant-countries"
    private const val API_TIMEOUT_MS = 6_000L

    private fun isContinental(tokenManager: TokenManager): Boolean {
        val level = tokenManager.tenantLevel?.uppercase()
        if (!level.isNullOrBlank()) return level == "CONTINENTAL"
        return tokenManager.userRole?.uppercase() in setOf("SUPER_ADMIN", "CONTINENTAL_ADMIN")
    }

    /** Fetches the user's countries and saves them for offline use (called on campaign refresh). */
    suspend fun refresh(api: CampaignApi, dao: RefDataCacheDao, tokenManager: TokenManager): List<String>? {
        if (isContinental(tokenManager)) return null
        val codes = api.getTenantCountryCodes() ?: return null
        if (codes.isNotEmpty()) {
            dao.deleteByType(CACHE_TYPE)
            dao.upsertAll(codes.mapIndexed { i, cc ->
                RefDataCacheEntity(type = CACHE_TYPE, itemId = cc, label = cc, sortOrder = i)
            })
        }
        return codes
    }

    /**
     * Allowed ISO codes, or null when every country is allowed (continental user). An REC or country
     * user whose countries were never fetched (first launch offline) is not restricted.
     */
    suspend fun allowedCodes(api: CampaignApi, dao: RefDataCacheDao, tokenManager: TokenManager): Set<String>? {
        if (isContinental(tokenManager)) return null
        val remote = withTimeoutOrNull(API_TIMEOUT_MS) { refresh(api, dao, tokenManager) }
        val codes = remote?.takeIf { it.isNotEmpty() }
            ?: dao.getByType(CACHE_TYPE).map { it.itemId.uppercase() }
        if (codes.isEmpty()) Log.w(TAG, "Country scope unknown for tenant ${tokenManager.tenantId}: not restricted")
        return codes.toSet().takeIf { it.isNotEmpty() }
    }
}
