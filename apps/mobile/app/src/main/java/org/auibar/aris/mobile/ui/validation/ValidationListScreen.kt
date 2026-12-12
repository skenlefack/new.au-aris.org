package org.auibar.aris.mobile.ui.validation

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.ScrollableTabRow
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import org.auibar.aris.mobile.R
import org.auibar.aris.mobile.data.remote.api.ReviewScope
import org.auibar.aris.mobile.data.remote.api.ReviewSubmissionDto
import org.auibar.aris.mobile.ui.theme.SyncConflict
import org.auibar.aris.mobile.ui.theme.SyncFailed
import org.auibar.aris.mobile.ui.theme.SyncPending
import org.auibar.aris.mobile.ui.theme.SyncSuccess

/** The validator's queue, as the web /workflow page: tabs by status, All / My data / To review. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ValidationListScreen(
    onOpenFiche: (submissionId: String) -> Unit,
    onBack: (() -> Unit)? = null,
    viewModel: ValidationListViewModel = hiltViewModel(),
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val snackbarHostState = remember { SnackbarHostState() }

    // Back from a fiche where a decision was taken: the queue and the badges must follow
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        var first = true
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                if (first) first = false else viewModel.refresh()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val bulkMsg = state.bulkResult?.let { (ok, ko) -> stringResource(R.string.validation_bulk_result, ok, ko) }
    LaunchedEffect(bulkMsg) {
        if (bulkMsg != null) {
            snackbarHostState.showSnackbar(bulkMsg)
            viewModel.dismissBulkResult()
        }
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbarHostState) },
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.validation_title)) },
                navigationIcon = {
                    if (onBack != null) {
                        IconButton(onClick = onBack) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.cd_back_button))
                        }
                    }
                },
                actions = {
                    IconButton(onClick = viewModel::refresh) {
                        Icon(Icons.Default.Refresh, contentDescription = stringResource(R.string.cd_refresh))
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.primary,
                    titleContentColor = MaterialTheme.colorScheme.onPrimary,
                    navigationIconContentColor = MaterialTheme.colorScheme.onPrimary,
                    actionIconContentColor = MaterialTheme.colorScheme.onPrimary,
                ),
            )
        },
        bottomBar = {
            if (state.bulkEnabled && state.selectedIds.isNotEmpty()) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TextButton(onClick = viewModel::clearSelection) { Text(stringResource(R.string.cancel)) }
                    Button(
                        onClick = viewModel::validateSelected,
                        enabled = !state.isBulkRunning,
                        modifier = Modifier.weight(1f),
                    ) {
                        if (state.isBulkRunning) {
                            CircularProgressIndicator(modifier = Modifier.padding(end = 8.dp), strokeWidth = 2.dp)
                        }
                        Text(stringResource(R.string.validation_bulk_validate, state.selectedIds.size))
                    }
                }
            }
        },
    ) { padding ->
        Column(modifier = Modifier.fillMaxSize().padding(padding)) {
            ScrollableTabRow(selectedTabIndex = state.activeTab.ordinal, edgePadding = 8.dp) {
                ValidationTab.entries.forEach { tab ->
                    Tab(
                        selected = state.activeTab == tab,
                        onClick = { viewModel.setActiveTab(tab) },
                        text = {
                            BadgedBox(badge = {
                                val n = state.tabCounts[tab] ?: 0
                                if (n > 0) Badge { Text(if (n > 999) "999+" else n.toString()) }
                            }) { Text(stringResource(tab.labelRes()), modifier = Modifier.padding(end = 12.dp)) }
                        },
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                ReviewScope.entries.forEach { scope ->
                    FilterChip(
                        selected = state.scope == scope,
                        onClick = { viewModel.setScope(scope) },
                        label = { Text(stringResource(scope.labelRes())) },
                    )
                }
            }

            OutlinedTextField(
                value = state.searchQuery,
                onValueChange = viewModel::setSearchQuery,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp),
                placeholder = { Text(stringResource(R.string.validation_search_placeholder)) },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                singleLine = true,
            )

            if (!state.canDecide) {
                Text(
                    text = stringResource(R.string.validation_read_only),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
                )
            } else if (state.bulkEnabled && state.visibleItems.isNotEmpty()) {
                TextButton(onClick = viewModel::selectAll, modifier = Modifier.padding(horizontal = 4.dp)) {
                    Text(stringResource(R.string.validation_select_all))
                }
            }

            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                when {
                    state.isLoading && state.items.isEmpty() ->
                        CircularProgressIndicator(modifier = Modifier.align(Alignment.Center))
                    state.errorMessage != null && state.items.isEmpty() -> Column(
                        modifier = Modifier.align(Alignment.Center).padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(stringResource(R.string.error_something_wrong), style = MaterialTheme.typography.titleSmall)
                        Text(state.errorMessage.orEmpty(), style = MaterialTheme.typography.bodySmall)
                        TextButton(onClick = viewModel::refresh) { Text(stringResource(R.string.retry)) }
                    }
                    state.visibleItems.isEmpty() -> Column(
                        modifier = Modifier.align(Alignment.Center).padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(stringResource(R.string.validation_no_items), style = MaterialTheme.typography.titleSmall)
                    }
                    else -> LazyColumn(
                        contentPadding = PaddingValues(12.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        items(state.visibleItems, key = { it.id }) { item ->
                            FicheRow(
                                item = item,
                                locale = state.locale,
                                selectable = state.bulkEnabled && item.status == "SUBMITTED",
                                selected = item.id in state.selectedIds,
                                onToggle = { viewModel.toggleSelection(item.id) },
                                onOpen = { onOpenFiche(item.id) },
                            )
                        }
                        item {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                TextButton(onClick = viewModel::previousPage, enabled = state.page > 1) {
                                    Text(stringResource(R.string.validation_previous))
                                }
                                Text(
                                    stringResource(R.string.validation_page_info, state.page, state.totalPages, state.total),
                                    style = MaterialTheme.typography.labelSmall,
                                )
                                TextButton(onClick = viewModel::nextPage, enabled = state.page < state.totalPages) {
                                    Text(stringResource(R.string.validation_next))
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun FicheRow(
    item: ReviewSubmissionDto,
    locale: String,
    selectable: Boolean,
    selected: Boolean,
    onToggle: () -> Unit,
    onOpen: () -> Unit,
) {
    Card(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onOpen),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
    ) {
        Row(modifier = Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            if (selectable) Checkbox(checked = selected, onCheckedChange = { onToggle() })
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = item.campaignLabel(locale).ifBlank { item.id.take(8) },
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                item.submittedByName?.let {
                    Text(stringResource(R.string.validation_submitted_by, it), style = MaterialTheme.typography.bodySmall)
                }
                Text(
                    text = listOfNotNull(item.submittedAt?.take(10), item.tenantName, item.domain).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                DuplicateBadge(item.duplicateStatus)
            }
            StatusChip(item.status)
        }
    }
}

@Composable
internal fun StatusChip(status: String) {
    val (label, color) = when (status) {
        "VALIDATED" -> R.string.validation_tab_validated to SyncSuccess
        "REJECTED" -> R.string.validation_tab_rejected to SyncFailed
        "RETURNED" -> R.string.validation_tab_returned to SyncConflict
        else -> R.string.validation_tab_to_validate to SyncPending
    }
    AssistChip(onClick = {}, label = { Text(stringResource(label), color = color, style = MaterialTheme.typography.labelSmall) })
}

@Composable
internal fun DuplicateBadge(duplicateStatus: String?) {
    val res = when (duplicateStatus) {
        "SUSPECTED" -> R.string.status_duplicate
        "JUSTIFIED" -> R.string.validation_duplicate_justified
        "DISTINCT" -> R.string.validation_duplicate_distinct
        else -> return
    }
    Text(
        text = stringResource(res),
        style = MaterialTheme.typography.labelSmall,
        color = if (duplicateStatus == "DISTINCT") MaterialTheme.colorScheme.onSurfaceVariant else SyncConflict,
    )
}

private fun ValidationTab.labelRes(): Int = when (this) {
    ValidationTab.TO_VALIDATE -> R.string.validation_tab_to_validate
    ValidationTab.REJECTED -> R.string.validation_tab_rejected
    ValidationTab.RETURNED -> R.string.validation_tab_returned
    ValidationTab.VALIDATED -> R.string.validation_tab_validated
}

private fun ReviewScope.labelRes(): Int = when (this) {
    ReviewScope.ALL -> R.string.validation_scope_all
    ReviewScope.MINE -> R.string.validation_scope_mine
    ReviewScope.TO_REVIEW -> R.string.validation_scope_to_review
}
