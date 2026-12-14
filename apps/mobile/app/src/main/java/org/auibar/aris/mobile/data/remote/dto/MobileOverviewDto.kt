package org.auibar.aris.mobile.data.remote.dto

import kotlinx.serialization.Serializable

/** GET /api/v1/analytics/mobile/overview — home dashboard, scoped to the user's tenant. */
@Serializable
data class MobileOverview(
    val scope: OverviewScope = OverviewScope(),
    val generatedAt: String = "",
    val me: OverviewMe = OverviewMe(),
    val kpis: OverviewKpis = OverviewKpis(),
    val weekly: List<OverviewWeek> = emptyList(),
    val campaigns: List<OverviewCampaign> = emptyList(),
    val coverage: OverviewCoverage = OverviewCoverage(),
    val recent: List<OverviewRecent> = emptyList(),
    val health: OverviewHealth = OverviewHealth(),
)

@Serializable
data class OverviewScope(
    /** CONTINENTAL | REC | MEMBER_STATE */
    val level: String = "",
    val tenantId: String = "",
    val name: String = "",
    val code: String = "",
    val countryCodes: List<String> = emptyList(),
)

@Serializable
data class OverviewMe(
    val total: Int = 0,
    val last30d: Int = 0,
    val pending: Int = 0,
    val validated: Int = 0,
    val returned: Int = 0,
    val rejected: Int = 0,
    val activeDays30d: Int = 0,
    val lastSubmittedAt: String? = null,
)

@Serializable
data class OverviewKpis(
    val submissionsTotal: Int = 0,
    val submissions30d: Int = 0,
    val submissionsPrev30d: Int = 0,
    val submissionsToday: Int = 0,
    val pendingValidation: Int = 0,
    val validated: Int = 0,
    val returned: Int = 0,
    val rejected: Int = 0,
    val validationRate: Double = 0.0,
    val activeCollectors30d: Int = 0,
    val countriesReporting30d: Int = 0,
    val geolocatedRate: Double = 0.0,
    val activeCampaigns: Int = 0,
)

@Serializable
data class OverviewWeek(val weekStart: String = "", val count: Int = 0)

@Serializable
data class OverviewCampaign(
    val id: String = "",
    val name: Map<String, String> = emptyMap(),
    val domain: String = "",
    val endDate: String? = null,
    val target: Int? = null,
    val submissions: Int = 0,
    val submissions7d: Int = 0,
)

@Serializable
data class OverviewCoverage(
    /** COUNTRY (REC / continental) or ADMIN1 (member state) */
    val level: String = "COUNTRY",
    val items: List<OverviewCoverageItem> = emptyList(),
)

@Serializable
data class OverviewCoverageItem(
    val code: String = "",
    val name: String = "",
    val nameFr: String = "",
    val count: Int = 0,
)

@Serializable
data class OverviewRecent(
    val id: String = "",
    val status: String = "",
    val submittedAt: String = "",
    val campaign: Map<String, String>? = null,
    val agent: String = "",
    val countryCode: String? = null,
)

@Serializable
data class OverviewHealth(
    val reports: Int = 0,
    val outbreaks: Long = 0,
    val diseases: Int = 0,
    val topDiseases: List<OverviewLabelValue> = emptyList(),
    val yearly: List<OverviewYear> = emptyList(),
)

@Serializable
data class OverviewLabelValue(val label: String = "", val value: Int = 0)

@Serializable
data class OverviewYear(val year: String = "", val value: Int = 0)
