package org.auibar.aris.mobile.data.cache

import android.util.Log
import org.auibar.aris.mobile.data.local.dao.CampaignDao
import org.auibar.aris.mobile.data.local.dao.FormTemplateDao
import org.auibar.aris.mobile.data.local.dao.RefDataCacheDao
import org.auibar.aris.mobile.data.local.entity.FormTemplateEntity
import org.auibar.aris.mobile.data.remote.api.CampaignApi
import org.auibar.aris.mobile.data.repository.toEntity
import org.auibar.aris.mobile.util.TokenManager
import javax.inject.Inject
import javax.inject.Singleton

/** Room id of a campaign's form as the agent's country fills it (base form + published extension). */
fun effectiveFormId(templateId: String, campaignId: String) = "${templateId}_eff_${campaignId}"

@Singleton
class CampaignRefresher @Inject constructor(
    private val campaignApi: CampaignApi,
    private val campaignDao: CampaignDao,
    private val formTemplateDao: FormTemplateDao,
    private val cachePolicy: CachePolicy,
    private val masterDataRefresher: MasterDataRefresher,
    private val tokenManager: TokenManager,
    private val refDataCacheDao: RefDataCacheDao,
) {
    companion object {
        private const val TAG = "CampaignRefresher"
    }

    /** Refresh campaigns if stale. */
    suspend fun refreshIfNeeded() {
        if (cachePolicy.isStale(CachePolicy.KEY_CAMPAIGNS, cachePolicy.campaignsTtlMs)) {
            refreshCampaigns()
        }
    }

    /** Force refresh — called on pull-to-refresh. */
    suspend fun forceRefresh() {
        refreshCampaigns()
        prefetchMissingTemplates()
    }

    /** Full refresh including ref data — used by initial sync. */
    suspend fun forceRefreshWithRefData() {
        refreshCampaigns()
        prefetchMissingTemplates()
        try {
            masterDataRefresher.forceRefreshAll()
        } catch (e: Exception) {
            Log.w(TAG, "Ref data pre-cache failed (non-blocking): ${e.message}")
        }
    }

    /** Refresh templates for a specific campaign. */
    suspend fun refreshTemplateForCampaign(templateId: String) {
        try {
            val dto = campaignApi.getFormTemplate(templateId) ?: return
            val now = System.currentTimeMillis()
            formTemplateDao.upsertAll(
                listOf(
                    FormTemplateEntity(
                        id = dto.id,
                        name = dto.name,
                        domain = dto.domain,
                        schema = dto.schema,
                        uiSchema = dto.uiSchema,
                        version = dto.version,
                        syncedAt = now,
                    )
                )
            )
            cachePolicy.markRefreshed(CachePolicy.KEY_TEMPLATES)
            Log.d(TAG, "Template refreshed: ${dto.id}")
        } catch (e: Exception) {
            Log.w(TAG, "Template refresh failed, using cache", e)
        }
    }

    /** Pre-fetch all templates for active campaigns that aren't cached yet. */
    private suspend fun prefetchMissingTemplates() {
        try {
            val campaigns = campaignDao.getAllActiveSync()
            val templateIds = campaigns.map { it.templateId }.filter { it.isNotBlank() }.distinct()
            val existingIds = formTemplateDao.getAllIds().toSet()
            val missing = templateIds.filter { it !in existingIds }
            for (id in missing) {
                try {
                    refreshTemplateForCampaign(id)
                } catch (_: Exception) {
                    // Skip individual template failures
                }
            }
            if (missing.isNotEmpty()) {
                Log.d(TAG, "Pre-cached ${missing.size} missing templates")
            }
            prefetchEffectiveForms(campaigns.map { it.id to it.templateId })
            // The lists these forms select from (breeds, age groups...) must be on the phone before going offline
            masterDataRefresher.refreshAllRefData()
        } catch (e: Exception) {
            Log.w(TAG, "Template pre-cache failed", e)
        }
    }

    /**
     * The form screen opens the country's version of each campaign form (base + extension); save it
     * now so a form never opened with network still opens in the field.
     */
    private suspend fun prefetchEffectiveForms(campaignTemplates: List<Pair<String, String>>) {
        val tenantId = tokenManager.tenantId ?: return
        var saved = 0
        for ((campaignId, templateId) in campaignTemplates) {
            if (templateId.isBlank()) continue
            val dto = campaignApi.getEffectiveForm(campaignId, templateId, tenantId) ?: continue
            formTemplateDao.upsertAll(
                listOf(
                    FormTemplateEntity(
                        id = effectiveFormId(templateId, campaignId),
                        name = dto.name,
                        domain = dto.domain,
                        schema = dto.schema,
                        uiSchema = dto.uiSchema,
                        version = dto.version,
                        syncedAt = System.currentTimeMillis(),
                    )
                )
            )
            saved++
        }
        Log.d(TAG, "Effective forms saved for offline: $saved/${campaignTemplates.size}")
    }

    /** Level names of the campaigns' countries (Province, Commune...), for the admin-location field offline. */
    private suspend fun saveAdminLevels(countryCodes: List<String>) {
        for (code in countryCodes.map { it.uppercase() }) {
            val levels = campaignApi.getAdminLevels(code) ?: continue
            if (levels.isNotEmpty()) AdminLevelStore.save(refDataCacheDao, code, levels)
        }
    }

    private suspend fun refreshCampaigns() {
        try {
            val response = campaignApi.getActiveCampaignsSafe()
            val now = System.currentTimeMillis()
            val entities = response.map { it.toEntity(now) }
            campaignDao.upsertAll(entities)
            saveAdminLevels(response.flatMap { it.targetCountries }.distinct())
            CountryScopeStore.refresh(campaignApi, refDataCacheDao, tokenManager)
            cachePolicy.markRefreshed(CachePolicy.KEY_CAMPAIGNS)
            Log.d(TAG, "Campaigns refreshed: ${entities.size} items")
        } catch (e: Exception) {
            Log.w(TAG, "Campaign refresh failed, using cache", e)
        }
    }
}
