package org.auibar.aris.mobile.ui.form

import android.Manifest
import android.util.Log
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Save
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import org.auibar.aris.mobile.R
import org.auibar.aris.mobile.sync.SyncWorker
import org.auibar.aris.mobile.ui.components.LoadingSpinner
import java.io.File

@Suppress("UNUSED_PARAMETER")
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FormFillScreen(
    campaignId: String,
    readOnly: Boolean = false,
    onBack: () -> Unit,
    viewModel: FormFillViewModel = hiltViewModel(),
) {
    val uiState by viewModel.uiState.collectAsStateWithLifecycle()
    val snackbarHostState = remember { SnackbarHostState() }
    val context = LocalContext.current

    // Field waiting for the GPS fix / the camera (each geo-point and photo field keeps its own answer)
    var locationFieldKey by rememberSaveable { mutableStateOf<String?>(null) }
    var photoFieldKey by rememberSaveable { mutableStateOf<String?>(null) }
    var photoPath by rememberSaveable { mutableStateOf<String?>(null) }

    val locationPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        val fieldKey = locationFieldKey ?: return@rememberLauncherForActivityResult
        if (permissions.values.any { it }) {
            val fusedClient = LocationServices.getFusedLocationProviderClient(context)
            try {
                // Last known fix if any, else ask for a fresh one (lastLocation is null after a reboot)
                fusedClient.lastLocation.addOnSuccessListener { last ->
                    if (last != null) {
                        viewModel.onLocationCaptured(fieldKey, last.latitude, last.longitude, last.accuracy)
                    } else {
                        fusedClient.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, null)
                            .addOnSuccessListener { fresh ->
                                if (fresh != null) viewModel.onLocationCaptured(fieldKey, fresh.latitude, fresh.longitude, fresh.accuracy)
                            }
                    }
                }
            } catch (e: SecurityException) { Log.w("FormFill", "Location denied", e) }
        }
    }

    val cameraLauncher = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { success ->
        val fieldKey = photoFieldKey
        val path = photoPath
        if (success && fieldKey != null && path != null) viewModel.onPhotoCaptured(fieldKey, path)
    }

    /** A new file per photo, in app storage (not the cache) until the fiche is sent. */
    fun takePhoto(fieldKey: String) {
        val dir = File(context.filesDir, "form-photos").apply { mkdirs() }
        val file = File(dir, "photo_${System.currentTimeMillis()}.jpg")
        photoFieldKey = fieldKey
        photoPath = file.absolutePath
        cameraLauncher.launch(FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file))
    }

    val draftSavedMsg = stringResource(R.string.form_saved)
    val submittedMsg = stringResource(R.string.form_submitted)

    // Back (arrow or phone button) must not silently throw away a fiche being filled in the field
    var showLeaveDialog by rememberSaveable { mutableStateOf(false) }
    var leaveAfterDraft by rememberSaveable { mutableStateOf(false) }
    val askBeforeLeaving = !readOnly && uiState.hasUnsavedAnswers
    val leave = { if (askBeforeLeaving) showLeaveDialog = true else onBack() }
    BackHandler(enabled = askBeforeLeaving) { showLeaveDialog = true }

    if (showLeaveDialog) {
        AlertDialog(
            onDismissRequest = { showLeaveDialog = false },
            title = { Text(stringResource(R.string.form_leave_title)) },
            text = { Text(stringResource(R.string.form_leave_message)) },
            confirmButton = {
                if (uiState.isEdit) {
                    TextButton(onClick = { showLeaveDialog = false }) { Text(stringResource(R.string.form_leave_stay)) }
                } else {
                    TextButton(onClick = {
                        showLeaveDialog = false
                        leaveAfterDraft = true
                        viewModel.saveDraft()
                    }) { Text(stringResource(R.string.save_draft)) }
                }
            },
            dismissButton = {
                Row {
                    if (!uiState.isEdit) {
                        TextButton(onClick = { showLeaveDialog = false }) { Text(stringResource(R.string.form_leave_stay)) }
                    }
                    TextButton(onClick = { showLeaveDialog = false; onBack() }) {
                        Text(stringResource(R.string.form_leave_discard), color = MaterialTheme.colorScheme.error)
                    }
                }
            },
        )
    }

    LaunchedEffect(Unit) {
        viewModel.events.collect { event ->
            when (event) {
                FormEvent.DraftSaved -> if (leaveAfterDraft) onBack() else snackbarHostState.showSnackbar(draftSavedMsg)
                FormEvent.Submitted -> {
                    // Send right away when online, like the web (the periodic worker is only the fallback)
                    SyncWorker.triggerNow(context)
                    snackbarHostState.showSnackbar(submittedMsg); onBack()
                }
                is FormEvent.Error -> snackbarHostState.showSnackbar(event.message)
            }
        }
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbarHostState) },
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(
                            uiState.templateName.ifBlank { stringResource(R.string.form_label) },
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            style = MaterialTheme.typography.titleSmall,
                        )
                        if (readOnly) {
                            Text(stringResource(R.string.preview_label), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.7f))
                        }
                    }
                },
                navigationIcon = {
                    IconButton(onClick = leave) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.cd_back_button))
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = if (readOnly) Color(0xFF1565C0) else MaterialTheme.colorScheme.primary,
                    titleContentColor = MaterialTheme.colorScheme.onPrimary,
                    navigationIconContentColor = MaterialTheme.colorScheme.onPrimary,
                ),
            )
        },
    ) { padding ->
        if (uiState.isLoading) {
            Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) { LoadingSpinner() }
        } else if (uiState.fields.isEmpty()) {
            Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(stringResource(R.string.no_form_fields), style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.height(8.dp))
                    Text(uiState.campaignName, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.height(16.dp))
                    OutlinedButton(onClick = onBack) { Text(stringResource(R.string.go_back)) }
                }
            }
        } else {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .verticalScroll(rememberScrollState()),
            ) {
                // Campaign name — compact
                Text(
                    uiState.campaignName,
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                )

                // Preview banner
                if (readOnly) {
                    Box(
                        Modifier.fillMaxWidth().padding(horizontal = 16.dp).clip(RoundedCornerShape(10.dp)).background(Color(0xFF1565C0).copy(alpha = 0.08f)).padding(10.dp),
                    ) {
                        Text(stringResource(R.string.preview_mode_msg), style = MaterialTheme.typography.bodySmall, color = Color(0xFF1565C0), textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                    }
                    Spacer(Modifier.height(8.dp))
                }

                // Form fields
                Box(Modifier.padding(horizontal = 16.dp)) {
                    FormRenderer(
                        fields = uiState.fields,
                        values = uiState.values,
                        errors = uiState.errors,
                        speciesOptions = uiState.speciesOptions,
                        diseaseOptions = uiState.diseaseOptions,
                        countryOptions = uiState.countryOptions,
                        countryLocked = uiState.countryLocked,
                        adminOptions = uiState.adminOptions,
                        adminFieldView = { viewModel.adminFieldView(it, uiState) },
                        masterDataOptions = uiState.masterDataOptions,
                        onValueChange = viewModel::onValueChange,
                        onCaptureLocation = { fieldKey ->
                            locationFieldKey = fieldKey
                            locationPermissionLauncher.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
                        },
                        onTakePhoto = { fieldKey -> takePhoto(fieldKey) },
                    )
                }

                Spacer(Modifier.height(16.dp))

                // Action buttons
                Box(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                    if (readOnly) {
                        OutlinedButton(
                            onClick = onBack,
                            modifier = Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp),
                            shape = RoundedCornerShape(12.dp),
                        ) {
                            Text(stringResource(R.string.close_preview), fontWeight = FontWeight.Medium)
                        }
                    } else {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            // A correction goes straight to the server (web edit page): no local draft
                            if (!uiState.isEdit) {
                                OutlinedButton(
                                    onClick = viewModel::saveDraft,
                                    modifier = Modifier.weight(1f).defaultMinSize(minHeight = 48.dp),
                                    shape = RoundedCornerShape(12.dp),
                                ) {
                                    Icon(Icons.Default.Save, contentDescription = null)
                                    Spacer(Modifier.width(6.dp))
                                    Text(stringResource(R.string.save_draft))
                                }
                            }
                            Button(
                                onClick = viewModel::submit,
                                enabled = !uiState.isSending,
                                modifier = Modifier.weight(1f).defaultMinSize(minHeight = 48.dp),
                                shape = RoundedCornerShape(12.dp),
                            ) {
                                Icon(Icons.AutoMirrored.Filled.Send, contentDescription = null)
                                Spacer(Modifier.width(6.dp))
                                Text(stringResource(R.string.submit))
                            }
                        }
                    }
                }

                Spacer(Modifier.height(32.dp))
            }
        }
    }
}
