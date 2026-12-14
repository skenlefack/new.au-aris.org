package org.auibar.aris.mobile.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.FactCheck
import androidx.compose.material.icons.automirrored.filled.TrendingUp
import androidx.compose.material.icons.filled.Campaign
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.CloudUpload
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.HourglassTop
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.Map
import androidx.compose.material.icons.filled.MonitorHeart
import androidx.compose.material.icons.filled.MyLocation
import androidx.compose.material.icons.filled.NoteAdd
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Public
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Today
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import org.auibar.aris.mobile.R
import org.auibar.aris.mobile.data.remote.dto.MobileOverview
import org.auibar.aris.mobile.data.remote.dto.OverviewCampaign
import org.auibar.aris.mobile.data.remote.dto.OverviewRecent
import org.auibar.aris.mobile.ui.theme.DomainAnimalHealth
import org.auibar.aris.mobile.ui.theme.DomainApiculture
import org.auibar.aris.mobile.ui.theme.DomainClimate
import org.auibar.aris.mobile.ui.theme.DomainFisheries
import org.auibar.aris.mobile.ui.theme.DomainGovernance
import org.auibar.aris.mobile.ui.theme.DomainLivestock
import org.auibar.aris.mobile.ui.theme.DomainPaid
import org.auibar.aris.mobile.ui.theme.DomainTrade
import org.auibar.aris.mobile.ui.theme.DomainWildlife
import org.auibar.aris.mobile.ui.theme.GradientDarkGreen
import org.auibar.aris.mobile.ui.theme.GradientMidGreen
import org.auibar.aris.mobile.ui.theme.GradientTeal
import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Calendar
import java.util.Locale

/**
 * Home dashboard: everything the user's tenant produces with ARIS, live from the server
 * (continental = all Member States, REC = its countries, country = itself), plus the
 * user's own activity. The last figures stay on the phone, so the screen also opens offline.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeDashboardScreen(
    onCollect: () -> Unit = {},
    onMyFiches: () -> Unit = {},
    onValidate: () -> Unit = {},
    onCampaignClick: (String) -> Unit = {},
    viewModel: HomeDashboardViewModel = hiltViewModel(),
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val overview = state.overview

    PullToRefreshBox(
        isRefreshing = state.isRefreshing && overview != null,
        onRefresh = viewModel::refresh,
        modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
    ) {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(bottom = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            item(key = "hero") { HeroHeader(state) }

            item(key = "actions") {
                QuickActions(
                    canValidate = state.canValidate,
                    toReview = overview?.kpis?.pendingValidation ?: 0,
                    onCollect = onCollect,
                    onMyFiches = onMyFiches,
                    onValidate = onValidate,
                )
            }

            if (overview == null) {
                item(key = "placeholder") { FirstLoad(state.isOnline) }
                return@LazyColumn
            }

            val section = Modifier.widthIn(max = 840.dp).padding(horizontal = 16.dp, vertical = 6.dp)

            item(key = "me") { MyActivityCard(overview, state.pendingLocal, section) }
            item(key = "kpis") { KpiGrid(overview, section) }
            item(key = "activity") { ActivityCard(overview, section) }
            item(key = "pipeline") { PipelineCard(overview, section) }
            // Campaigns with fiches first; open ones still empty only when nothing has started yet
            val campaigns = overview.campaigns.filter { it.submissions > 0 }.ifEmpty { overview.campaigns.take(3) }
            if (campaigns.isNotEmpty()) {
                item(key = "campaigns") { CampaignsSection(campaigns, onCampaignClick) }
            }
            if (overview.coverage.items.isNotEmpty()) {
                item(key = "coverage") { CoverageCard(overview, section) }
            }
            if (overview.health.reports > 0) {
                item(key = "health") { HealthCard(overview, section) }
            }
            if (overview.recent.isNotEmpty()) {
                item(key = "recent") { RecentCard(overview.recent, section) }
            }
            if (overview.kpis.submissionsTotal == 0) {
                item(key = "empty") {
                    Text(
                        stringResource(R.string.home_empty),
                        modifier = section.padding(vertical = 12.dp),
                        textAlign = TextAlign.Center,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

// ── Hero ──────────────────────────────────────────────────────
@Composable
private fun HeroHeader(state: HomeDashboardUiState) {
    val overview = state.overview
    val scope = overview?.scope
    val greeting = when (Calendar.getInstance().get(Calendar.HOUR_OF_DAY)) {
        in 0..11 -> stringResource(R.string.home_greeting_morning)
        in 12..17 -> stringResource(R.string.home_greeting_afternoon)
        else -> stringResource(R.string.home_greeting_evening)
    }

    Box(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(bottomStart = 28.dp, bottomEnd = 28.dp))
            .background(Brush.linearGradient(listOf(GradientDarkGreen, GradientMidGreen, GradientTeal))),
    ) {
        Column(Modifier.widthIn(max = 840.dp).padding(horizontal = 20.dp, vertical = 18.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(
                        if (state.firstName.isNotBlank()) "$greeting, ${state.firstName}" else greeting,
                        color = Color.White,
                        fontSize = 22.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (scope != null) {
                        Spacer(Modifier.height(4.dp))
                        ScopeLine(scope.level, scope.name, scope.code, scope.countryCodes.size)
                    }
                }
            }

            Spacer(Modifier.height(18.dp))

            if (overview != null) {
                val k = overview.kpis
                val total = animatedCount(k.submissionsTotal)
                Text(
                    stringResource(R.string.home_kpi_fiches).uppercase(),
                    color = Color.White.copy(alpha = 0.7f),
                    fontSize = 11.sp,
                    letterSpacing = 1.2.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                Row(verticalAlignment = Alignment.Bottom) {
                    Text(formatNumber(total), color = Color.White, fontSize = 40.sp, fontWeight = FontWeight.ExtraBold)
                    Spacer(Modifier.width(12.dp))
                    DeltaChip(k.submissions30d, k.submissionsPrev30d, Modifier.padding(bottom = 10.dp))
                }
                Text(
                    "${stringResource(R.string.home_kpi_30d)} : ${formatNumber(k.submissions30d)}  ·  " +
                        stringResource(R.string.home_kpi_today, k.submissionsToday),
                    color = Color.White.copy(alpha = 0.85f),
                    fontSize = 13.sp,
                )
                Spacer(Modifier.height(10.dp))
                FreshnessLine(state)
            }

            if (state.pendingLocal > 0) {
                Spacer(Modifier.height(12.dp))
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
                        .background(Gold.copy(alpha = 0.22f)).padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Default.CloudUpload, null, tint = Gold, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(
                        stringResource(R.string.home_outbox, state.pendingLocal),
                        color = Color.White,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
    }
}

/** Tenant name, then "Continental View · 55 Member States" / "IGAD View · 8 Member States" / "Burundi View" */
@Composable
private fun ScopeLine(level: String, name: String, code: String, countryCount: Int) {
    val locale = LocalConfiguration.current.locales[0]
    val (icon, label) = when (level) {
        "CONTINENTAL" -> "🌍" to stringResource(R.string.home_scope_continental)
        "REC" -> "🤝" to stringResource(R.string.home_scope_rec, code.ifBlank { name }, countryCount)
        else -> {
            // Short country name in the app language ("Republic of Burundi" → "Burundi")
            val country = Locale("", code).getDisplayCountry(locale)
                .takeIf { code.length == 2 && it.isNotBlank() && !it.equals(code, ignoreCase = true) }
                ?: name
            (flagOf(code).ifEmpty { "📍" }) to stringResource(R.string.home_scope_country, country)
        }
    }
    if (name.isNotBlank()) {
        Text(
            name,
            color = Color.White.copy(alpha = 0.8f),
            fontSize = 12.sp,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        Spacer(Modifier.height(4.dp))
    }
    Row(
        Modifier.clip(RoundedCornerShape(50)).background(Color.White.copy(alpha = 0.16f))
            .padding(horizontal = 10.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(icon, fontSize = 15.sp)
        Spacer(Modifier.width(6.dp))
        Text(
            label,
            color = Color.White,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun DeltaChip(current: Int, previous: Int, modifier: Modifier = Modifier) {
    if (previous <= 0 && current <= 0) return
    val pct = if (previous > 0) ((current - previous) * 100f / previous) else 100f
    val up = pct >= 0
    Row(
        modifier.clip(RoundedCornerShape(50))
            .background((if (up) Color(0xFF4ADE80) else Color(0xFFF87171)).copy(alpha = 0.2f))
            .padding(horizontal = 8.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            (if (up) "▲ +" else "▼ ") + "%.0f%%".format(pct),
            color = Color.White,
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold,
        )
        Spacer(Modifier.width(4.dp))
        Text(stringResource(R.string.home_vs_prev), color = Color.White.copy(alpha = 0.75f), fontSize = 10.sp)
    }
}

@Composable
private fun FreshnessLine(state: HomeDashboardUiState) {
    val fetchedAt = state.fetchedAt ?: return
    val ago = relativeTime(fetchedAt)
    val text = when {
        state.isRefreshing -> null
        state.refreshFailed || !state.isOnline -> stringResource(R.string.home_refresh_failed, ago)
        else -> stringResource(R.string.home_updated, ago)
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (state.isRefreshing) {
            CircularProgressIndicator(Modifier.size(12.dp), color = Color.White, strokeWidth = 1.5.dp)
        } else {
            Icon(Icons.Default.Schedule, null, tint = Color.White.copy(alpha = 0.7f), modifier = Modifier.size(13.dp))
        }
        if (text != null) {
            Spacer(Modifier.width(6.dp))
            Text(text, color = Color.White.copy(alpha = 0.7f), fontSize = 11.sp)
        }
    }
}

// ── Quick actions ─────────────────────────────────────────────
@Composable
private fun QuickActions(
    canValidate: Boolean,
    toReview: Int,
    onCollect: () -> Unit,
    onMyFiches: () -> Unit,
    onValidate: () -> Unit,
) {
    Row(
        Modifier.widthIn(max = 840.dp).fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        ActionButton(Icons.Default.NoteAdd, stringResource(R.string.home_action_collect), MaterialTheme.colorScheme.primary, Modifier.weight(1f), onClick = onCollect)
        ActionButton(Icons.Default.Inventory2, stringResource(R.string.home_action_my_fiches), StatusPending, Modifier.weight(1f), onClick = onMyFiches)
        if (canValidate) {
            ActionButton(
                Icons.AutoMirrored.Filled.FactCheck,
                stringResource(R.string.home_action_validate),
                StatusReturned,
                Modifier.weight(1f),
                badge = toReview,
                onClick = onValidate,
            )
        }
    }
}

@Composable
private fun ActionButton(
    icon: ImageVector,
    label: String,
    color: Color,
    modifier: Modifier = Modifier,
    badge: Int = 0,
    onClick: () -> Unit,
) {
    Card(
        modifier = modifier.clickable(onClick = onClick),
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 2.dp),
    ) {
        Column(
            Modifier.fillMaxWidth().padding(vertical = 12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box {
                Box(
                    Modifier.size(40.dp).clip(CircleShape).background(color.copy(alpha = 0.14f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(icon, null, tint = color, modifier = Modifier.size(22.dp))
                }
                if (badge > 0) {
                    Box(
                        Modifier.align(Alignment.TopEnd).clip(RoundedCornerShape(50)).background(StatusRejected)
                            .padding(horizontal = 5.dp, vertical = 1.dp),
                    ) {
                        Text(if (badge > 99) "99+" else badge.toString(), color = Color.White, fontSize = 9.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
            Spacer(Modifier.height(6.dp))
            Text(label, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, maxLines = 1)
        }
    }
}

// ── My activity ───────────────────────────────────────────────
@Composable
private fun MyActivityCard(overview: MobileOverview, pendingLocal: Int, modifier: Modifier) {
    val me = overview.me
    val decided = me.validated + me.returned + me.rejected
    val acceptance = if (decided > 0) me.validated.toFloat() / decided else 0f
    SectionCard(
        title = stringResource(R.string.home_my_activity),
        subtitle = stringResource(R.string.home_my_total, me.total),
        icon = Icons.Default.Person,
        modifier = modifier,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            ProgressRing(acceptance, StatusValidated, Modifier.size(96.dp)) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("${(acceptance * 100).toInt()}%", fontSize = 20.sp, fontWeight = FontWeight.ExtraBold)
                    Text(stringResource(R.string.home_my_acceptance), fontSize = 10.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                MiniStat(stringResource(R.string.home_my_30d), me.last30d, MaterialTheme.colorScheme.primary)
                MiniStat(stringResource(R.string.home_my_validated), me.validated, StatusValidated)
                MiniStat(stringResource(R.string.home_my_pending), me.pending + pendingLocal, StatusPending)
                MiniStat(stringResource(R.string.home_my_to_fix), me.returned, StatusReturned)
            }
        }
        Spacer(Modifier.height(12.dp))
        // One dot per active day this month: a quick picture of regularity in the field
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                repeat(30) { i ->
                    Box(
                        Modifier.size(width = 6.dp, height = 14.dp).clip(RoundedCornerShape(3.dp))
                            .background(
                                if (i < me.activeDays30d) MaterialTheme.colorScheme.primary
                                else MaterialTheme.colorScheme.surfaceVariant,
                            ),
                    )
                }
            }
        }
        Spacer(Modifier.height(4.dp))
        Text(
            stringResource(R.string.home_my_active_days, me.activeDays30d),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun MiniStat(label: String, value: Int, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(color))
        Spacer(Modifier.width(8.dp))
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(formatNumber(animatedCount(value)), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold)
    }
}

// ── KPI grid ──────────────────────────────────────────────────
@Composable
private fun KpiGrid(overview: MobileOverview, modifier: Modifier) {
    val k = overview.kpis
    val national = overview.scope.level == "MEMBER_STATE"
    val tiles = listOf(
        Triple(Icons.Default.HourglassTop, stringResource(R.string.home_kpi_pending), formatNumber(animatedCount(k.pendingValidation))) to StatusPending,
        Triple(Icons.Default.CheckCircle, stringResource(R.string.home_kpi_rate), "${"%.0f".format(k.validationRate)}%") to StatusValidated,
        Triple(Icons.Default.Groups, stringResource(R.string.home_kpi_collectors), formatNumber(animatedCount(k.activeCollectors30d))) to Color(0xFF8B5CF6),
        if (national) {
            Triple(Icons.Default.MyLocation, stringResource(R.string.home_kpi_gps), "${"%.0f".format(k.geolocatedRate)}%") to Color(0xFF0891B2)
        } else {
            Triple(Icons.Default.Public, stringResource(R.string.home_kpi_countries), formatNumber(animatedCount(k.countriesReporting30d))) to Color(0xFF0891B2)
        },
        Triple(Icons.Default.Campaign, stringResource(R.string.home_kpi_campaigns), formatNumber(animatedCount(k.activeCampaigns))) to StatusReturned,
        Triple(Icons.Default.Today, stringResource(R.string.home_kpi_30d), formatNumber(animatedCount(k.submissions30d))) to MaterialTheme.colorScheme.primary,
    )
    val columns = if (LocalConfiguration.current.screenWidthDp >= 600) 3 else 2
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        tiles.chunked(columns).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                row.forEach { (t, color) ->
                    KpiTile(t.first, t.second, t.third, color, Modifier.weight(1f))
                }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

// ── Activity ──────────────────────────────────────────────────
@Composable
private fun ActivityCard(overview: MobileOverview, modifier: Modifier) {
    val weeks = overview.weekly
    val fmt = remember { DateTimeFormatter.ofPattern("d/M") }
    val labels = remember(weeks) {
        weeks.map { w -> runCatching { LocalDate.parse(w.weekStart).format(fmt) }.getOrDefault("") }
    }
    SectionCard(
        title = stringResource(R.string.home_activity_title),
        subtitle = stringResource(R.string.home_activity_sub),
        icon = Icons.AutoMirrored.Filled.TrendingUp,
        modifier = modifier,
        trailing = {
            Text(formatNumber(weeks.sumOf { it.count }), fontWeight = FontWeight.ExtraBold, fontSize = 18.sp)
        },
    ) {
        WeeklyBars(weeks.map { it.count }, labels)
    }
}

// ── Validation circuit ────────────────────────────────────────
@Composable
private fun PipelineCard(overview: MobileOverview, modifier: Modifier) {
    val k = overview.kpis
    SectionCard(
        title = stringResource(R.string.home_pipeline_title),
        icon = Icons.AutoMirrored.Filled.FactCheck,
        accent = StatusValidated,
        modifier = modifier,
        trailing = {
            Text("${"%.0f".format(k.validationRate)}%", fontWeight = FontWeight.ExtraBold, fontSize = 18.sp, color = StatusValidated)
        },
    ) {
        StackedBar(
            listOf(
                k.validated to StatusValidated,
                k.pendingValidation to StatusPending,
                k.returned to StatusReturned,
                k.rejected to StatusRejected,
            ),
        )
        Spacer(Modifier.height(12.dp))
        Row(Modifier.fillMaxWidth()) {
            LegendItem(StatusValidated, stringResource(R.string.home_status_validated), formatNumber(k.validated), Modifier.weight(1f))
            LegendItem(StatusPending, stringResource(R.string.home_status_pending), formatNumber(k.pendingValidation), Modifier.weight(1f))
        }
        Spacer(Modifier.height(6.dp))
        Row(Modifier.fillMaxWidth()) {
            LegendItem(StatusReturned, stringResource(R.string.home_status_returned), formatNumber(k.returned), Modifier.weight(1f))
            LegendItem(StatusRejected, stringResource(R.string.home_status_rejected), formatNumber(k.rejected), Modifier.weight(1f))
        }
    }
}

// ── Campaigns ─────────────────────────────────────────────────
@Composable
private fun CampaignsSection(campaigns: List<OverviewCampaign>, onCampaignClick: (String) -> Unit) {
    Column(Modifier.widthIn(max = 840.dp).fillMaxWidth().padding(vertical = 6.dp)) {
        Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Default.Campaign, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(8.dp))
            Text(stringResource(R.string.home_campaigns_title), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        }
        Spacer(Modifier.height(10.dp))
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            items(campaigns, key = { it.id }) { c -> CampaignCard(c) { onCampaignClick(c.id) } }
        }
    }
}

@Composable
private fun CampaignCard(campaign: OverviewCampaign, onClick: () -> Unit) {
    val color = domainColor(campaign.domain)
    val daysLeft = campaign.endDate?.let {
        runCatching { ChronoUnit.DAYS.between(LocalDate.now(), LocalDate.parse(it)) }.getOrNull()
    }
    Card(
        modifier = Modifier.width(250.dp).height(196.dp).clickable(onClick = onClick),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 2.dp),
    ) {
        Box(Modifier.fillMaxWidth().height(6.dp).background(Brush.horizontalGradient(listOf(color, color.copy(alpha = 0.4f)))))
        Column(Modifier.fillMaxSize().padding(14.dp)) {
            Text(
                localized(campaign.name),
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.height(40.dp),
            )
            Spacer(Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.Bottom) {
                Text(formatNumber(campaign.submissions), fontSize = 24.sp, fontWeight = FontWeight.ExtraBold, color = color)
                Spacer(Modifier.width(6.dp))
                Text(
                    stringResource(R.string.home_campaign_fiches, campaign.submissions).substringAfter(' '),
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(bottom = 4.dp),
                )
            }
            val target = campaign.target
            if (target != null && target > 0) {
                Spacer(Modifier.height(6.dp))
                val progress = animatedFraction(campaign.submissions.toFloat() / target)
                Box(
                    Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant),
                ) {
                    Box(Modifier.fillMaxHeight().fillMaxWidth(progress).clip(RoundedCornerShape(3.dp)).background(color))
                }
                Text(
                    "${formatNumber(campaign.submissions)} / ${formatNumber(target)}",
                    fontSize = 10.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Spacer(Modifier.weight(1f))
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (campaign.submissions7d > 0) {
                    Text(
                        stringResource(R.string.home_campaign_week, campaign.submissions7d),
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = StatusValidated,
                    )
                }
                Spacer(Modifier.weight(1f))
                Text(
                    when {
                        daysLeft == null -> stringResource(R.string.home_campaign_open)
                        daysLeft >= 0 -> stringResource(R.string.home_campaign_days_left, daysLeft.toInt())
                        else -> ""
                    },
                    fontSize = 11.sp,
                    color = if (daysLeft != null && daysLeft in 0..7) StatusRejected else MaterialTheme.colorScheme.onSurfaceVariant,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}

// ── Coverage ──────────────────────────────────────────────────
@Composable
private fun CoverageCard(overview: MobileOverview, modifier: Modifier) {
    val byCountry = overview.coverage.level == "COUNTRY"
    val french = currentLanguage() == "fr"
    val items = overview.coverage.items
    val maxValue = items.maxOfOrNull { it.count } ?: 1
    SectionCard(
        title = stringResource(if (byCountry) R.string.home_coverage_country else R.string.home_coverage_admin1),
        icon = Icons.Default.Map,
        accent = Color(0xFF0891B2),
        modifier = modifier,
    ) {
        items.forEachIndexed { i, item ->
            RankedBar(
                label = if (french) item.nameFr else item.name,
                value = item.count,
                maxValue = maxValue,
                color = if (i == 0) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.primary.copy(alpha = 0.55f),
                leading = if (byCountry) flagOf(item.code) else "",
            )
        }
    }
}

// ── Health situation (historical) ─────────────────────────────
@Composable
private fun HealthCard(overview: MobileOverview, modifier: Modifier) {
    val h = overview.health
    val palette = listOf(DomainAnimalHealth, StatusReturned, Color(0xFF8B5CF6), Color(0xFF0891B2), StatusPending)
    SectionCard(
        title = stringResource(R.string.home_health_title),
        subtitle = stringResource(R.string.home_health_sub),
        icon = Icons.Default.MonitorHeart,
        accent = DomainAnimalHealth,
        modifier = modifier,
    ) {
        Row(Modifier.fillMaxWidth()) {
            HealthStat(stringResource(R.string.home_health_reports), formatNumber(animatedCount(h.reports)), Modifier.weight(1f))
            HealthStat(stringResource(R.string.home_health_outbreaks), formatNumber(h.outbreaks), Modifier.weight(1f))
            HealthStat(stringResource(R.string.home_health_diseases), formatNumber(animatedCount(h.diseases)), Modifier.weight(1f))
        }
        if (h.topDiseases.isNotEmpty()) {
            Spacer(Modifier.height(10.dp))
            val maxValue = h.topDiseases.maxOf { it.value }
            h.topDiseases.forEachIndexed { i, d ->
                RankedBar(cleanDisease(d.label), d.value, maxValue, palette[i % palette.size])
            }
        }
        if (h.yearly.size > 1) {
            Spacer(Modifier.height(10.dp))
            WeeklyBars(
                h.yearly.map { it.value },
                h.yearly.map { it.year.takeLast(2).let { y -> "'$y" } },
                barColor = DomainAnimalHealth,
                highlight = DomainAnimalHealth,
                chartHeight = 90.dp,
            )
        }
    }
}

@Composable
private fun HealthStat(label: String, value: String, modifier: Modifier) {
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(value, fontSize = 20.sp, fontWeight = FontWeight.ExtraBold, color = DomainAnimalHealth)
        Text(label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

// ── Recent fiches ─────────────────────────────────────────────
@Composable
private fun RecentCard(recent: List<OverviewRecent>, modifier: Modifier) {
    SectionCard(
        title = stringResource(R.string.home_recent_title),
        icon = Icons.Default.Schedule,
        accent = StatusPending,
        modifier = modifier,
    ) {
        recent.forEachIndexed { i, r ->
            val color = statusColor(r.status)
            Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(10.dp).clip(CircleShape).background(color))
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(
                        r.campaign?.let { localized(it) } ?: "—",
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        listOf(flagOf(r.countryCode), r.agent).filter { it.isNotBlank() }.joinToString("  "),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text(statusLabel(r.status), fontSize = 11.sp, fontWeight = FontWeight.Bold, color = color)
                    Text(
                        runCatching { relativeTime(Instant.parse(r.submittedAt).toEpochMilli()) }.getOrDefault(""),
                        fontSize = 10.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

// ── First load / no data ──────────────────────────────────────
@Composable
private fun FirstLoad(online: Boolean) {
    Column(
        Modifier.fillMaxWidth().padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (online) {
            CircularProgressIndicator()
            Spacer(Modifier.height(12.dp))
            Text(stringResource(R.string.home_first_load), color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
            Icon(Icons.Default.CloudOff, null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(40.dp))
            Spacer(Modifier.height(12.dp))
            Text(
                stringResource(R.string.home_no_data_offline),
                textAlign = TextAlign.Center,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

// ── Helpers ───────────────────────────────────────────────────
@Composable
private fun currentLanguage(): String = LocalConfiguration.current.locales[0]?.language ?: Locale.getDefault().language

@Composable
private fun localized(names: Map<String, String>): String {
    val lang = currentLanguage()
    return names[lang] ?: names["en"] ?: names["fr"] ?: names.values.firstOrNull().orEmpty()
}

@Composable
private fun relativeTime(epochMillis: Long): String {
    val minutes = (System.currentTimeMillis() - epochMillis) / 60_000
    return when {
        minutes < 1 -> stringResource(R.string.home_just_now)
        minutes < 60 -> stringResource(R.string.home_minutes_ago, minutes.toInt())
        minutes < 60 * 24 -> stringResource(R.string.home_hours_ago, (minutes / 60).toInt())
        else -> stringResource(R.string.home_days_ago, (minutes / (60 * 24)).toInt())
    }
}

private fun statusColor(status: String): Color = when (status) {
    "VALIDATED" -> StatusValidated
    "RETURNED" -> StatusReturned
    "REJECTED" -> StatusRejected
    else -> StatusPending
}

@Composable
private fun statusLabel(status: String): String = when (status) {
    "VALIDATED" -> stringResource(R.string.home_status_validated)
    "RETURNED" -> stringResource(R.string.home_status_returned)
    "REJECTED" -> stringResource(R.string.home_status_rejected)
    else -> stringResource(R.string.home_status_pending)
}

private fun domainColor(domain: String): Color = when (domain.lowercase().replace('-', '_')) {
    "animal_health", "health" -> DomainAnimalHealth
    "livestock", "livestock_prod", "livestock_production" -> DomainLivestock
    "fisheries" -> DomainFisheries
    "trade", "trade_sps" -> DomainTrade
    "wildlife" -> DomainWildlife
    "apiculture" -> DomainApiculture
    "governance" -> DomainGovernance
    "climate", "climate_env" -> DomainClimate
    "paid" -> DomainPaid
    else -> GradientMidGreen
}

/** Historical disease labels sometimes carry codes or underscores ("PPR_peste_des_petits"). */
private fun cleanDisease(label: String): String =
    label.replace('_', ' ').trim().replaceFirstChar { it.uppercase() }.take(40)
