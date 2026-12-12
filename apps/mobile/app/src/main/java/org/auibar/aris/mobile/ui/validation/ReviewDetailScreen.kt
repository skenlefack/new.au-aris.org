package org.auibar.aris.mobile.ui.validation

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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import org.auibar.aris.mobile.R
import org.auibar.aris.mobile.data.remote.api.ReviewHistoryEntryDto
import org.auibar.aris.mobile.ui.theme.SyncFailed

/** One fiche for the validator: answers with the form's labels, history, and the three decisions. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReviewDetailScreen(
    onBack: () -> Unit,
    onCorrect: (campaignId: String, templateId: String?, serverId: String) -> Unit = { _, _, _ -> },
    viewModel: ReviewDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val snackbarHostState = remember { SnackbarHostState() }

    // Back from a correction: show the fiche as the server now has it
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        var first = true
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                if (first) first = false else viewModel.load()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    LaunchedEffect(Unit) { viewModel.decided.collect { onBack() } }
    LaunchedEffect(Unit) { viewModel.errors.collect { snackbarHostState.showSnackbar(it) } }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbarHostState) },
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.validation_detail_title)) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.cd_back_button))
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.primary,
                    titleContentColor = MaterialTheme.colorScheme.onPrimary,
                    navigationIconContentColor = MaterialTheme.colorScheme.onPrimary,
                ),
            )
        },
        bottomBar = {
            val fiche = state.detail?.submission
            if (state.canCorrect && fiche != null && !state.canValidate) {
                Button(
                    onClick = { onCorrect(fiche.campaignId.orEmpty(), fiche.templateId, fiche.id) },
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                ) { Text(stringResource(R.string.fiche_correct)) }
            }
            if (state.canValidate) {
                Column(modifier = Modifier.fillMaxWidth().padding(12.dp)) {
                    if (state.isOwnFiche) {
                        Text(
                            stringResource(R.string.validation_own_fiche),
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.padding(bottom = 6.dp),
                        )
                    }
                    if (state.canCorrect && fiche != null) {
                        OutlinedButton(
                            onClick = { onCorrect(fiche.campaignId.orEmpty(), fiche.templateId, fiche.id) },
                            modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp),
                        ) { Text(stringResource(R.string.fiche_correct)) }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (state.canRejectOrReturn) {
                            OutlinedButton(
                                onClick = { viewModel.ask(ReviewDecision.REJECT) },
                                modifier = Modifier.weight(1f),
                            ) { Text(stringResource(R.string.validation_reject), color = SyncFailed) }
                            OutlinedButton(
                                onClick = { viewModel.ask(ReviewDecision.RETURN) },
                                modifier = Modifier.weight(1f),
                            ) { Text(stringResource(R.string.validation_return)) }
                        }
                        Button(
                            onClick = { viewModel.ask(ReviewDecision.VALIDATE) },
                            modifier = Modifier.weight(1f),
                        ) { Text(stringResource(R.string.validation_validate)) }
                    }
                }
            }
        },
    ) { padding ->
        Box(modifier = Modifier.fillMaxSize().padding(padding)) {
            val detail = state.detail
            when {
                state.isLoading -> CircularProgressIndicator(modifier = Modifier.align(Alignment.Center))
                detail == null -> Column(
                    modifier = Modifier.align(Alignment.Center).padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(stringResource(R.string.error_something_wrong))
                    Text(state.errorMessage.orEmpty(), style = MaterialTheme.typography.bodySmall)
                    TextButton(onClick = viewModel::load) { Text(stringResource(R.string.retry)) }
                }
                else -> LazyColumn(
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    val s = detail.submission
                    item {
                        Text(s.campaignLabel(state.locale), style = MaterialTheme.typography.titleMedium)
                        s.submittedByName?.let {
                            Text(stringResource(R.string.validation_submitted_by, it), style = MaterialTheme.typography.bodySmall)
                        }
                        Text(
                            listOfNotNull(s.submittedAt?.take(16)?.replace('T', ' '), s.tenantName).joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            StatusChip(s.status)
                        }
                        DuplicateBadge(s.duplicateStatus)
                    }

                    item {
                        Text(
                            stringResource(R.string.validation_answers),
                            style = MaterialTheme.typography.titleSmall,
                            modifier = Modifier.padding(top = 8.dp),
                        )
                    }
                    if (detail.fields.isEmpty()) {
                        item { Text(stringResource(R.string.validation_no_answers), style = MaterialTheme.typography.bodySmall) }
                    }
                    var lastSection: String? = null
                    detail.fields.forEach { f ->
                        if (f.section != null && f.section != lastSection) {
                            lastSection = f.section
                            item {
                                Text(
                                    f.section,
                                    style = MaterialTheme.typography.labelLarge,
                                    color = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.padding(top = 8.dp),
                                )
                            }
                        }
                        item {
                            Column(modifier = Modifier.fillMaxWidth()) {
                                Text(f.label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                Text(f.value, style = MaterialTheme.typography.bodyMedium)
                                HorizontalDivider(modifier = Modifier.padding(top = 4.dp))
                            }
                        }
                    }

                    if (detail.history.isNotEmpty()) {
                        item {
                            Text(
                                stringResource(R.string.validation_history),
                                style = MaterialTheme.typography.titleSmall,
                                modifier = Modifier.padding(top = 12.dp),
                            )
                        }
                        items(detail.history, key = { it.id.ifBlank { it.hashCode().toString() } }) { h -> HistoryRow(h) }
                    }
                }
            }
        }
    }

    state.pendingDecision?.let { decision ->
        DecisionDialog(
            decision = decision,
            busy = state.isDeciding,
            onDismiss = viewModel::dismiss,
            onConfirm = viewModel::confirm,
        )
    }
}

@Composable
private fun HistoryRow(h: ReviewHistoryEntryDto) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(10.dp)) {
            Text(historyLabel(h.action), style = MaterialTheme.typography.labelLarge)
            Text(
                listOfNotNull(h.at?.take(16)?.replace('T', ' '), h.actor?.name).joinToString(" · "),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            h.reason?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
        }
    }
}

@Composable
private fun historyLabel(action: String): String = when (action) {
    "VALIDATE" -> stringResource(R.string.validation_hist_validate)
    "REJECT" -> stringResource(R.string.validation_hist_reject)
    "RETURN" -> stringResource(R.string.validation_hist_return)
    "REQUEST_CORRECTION" -> stringResource(R.string.validation_hist_request_correction)
    "CORRECT" -> stringResource(R.string.validation_hist_correct)
    "RESUBMIT" -> stringResource(R.string.validation_hist_resubmit)
    else -> action
}

/** Reject and return need a reason (web rule); validate is a simple confirmation. */
@Composable
private fun DecisionDialog(
    decision: ReviewDecision,
    busy: Boolean,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var reason by remember { mutableStateOf("") }
    val needsReason = decision != ReviewDecision.VALIDATE
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = {
            Text(
                stringResource(
                    when (decision) {
                        ReviewDecision.VALIDATE -> R.string.validation_validate_confirm
                        ReviewDecision.RETURN -> R.string.validation_return_title
                        ReviewDecision.REJECT -> R.string.validation_reject_title
                    },
                ),
            )
        },
        text = {
            if (needsReason) {
                OutlinedTextField(
                    value = reason,
                    onValueChange = { reason = it.take(500) },
                    placeholder = { Text(stringResource(R.string.validation_reason_required)) },
                    minLines = 3,
                )
            }
        },
        confirmButton = {
            Button(
                onClick = { onConfirm(reason.trim()) },
                enabled = !busy && (!needsReason || reason.isNotBlank()),
                colors = if (decision == ReviewDecision.REJECT) {
                    ButtonDefaults.buttonColors(containerColor = SyncFailed)
                } else {
                    ButtonDefaults.buttonColors()
                },
            ) {
                Text(
                    stringResource(
                        when (decision) {
                            ReviewDecision.VALIDATE -> R.string.validation_validate
                            ReviewDecision.RETURN -> R.string.validation_return
                            ReviewDecision.REJECT -> R.string.validation_reject
                        },
                    ),
                )
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !busy) { Text(stringResource(R.string.cancel)) }
        },
    )
}
