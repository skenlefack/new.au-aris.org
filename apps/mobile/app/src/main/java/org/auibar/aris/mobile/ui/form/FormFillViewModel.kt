package org.auibar.aris.mobile.ui.form

import android.util.Log
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.auibar.aris.mobile.data.cache.AdminLevelStore
import org.auibar.aris.mobile.data.cache.CountryScopeStore
import org.auibar.aris.mobile.data.cache.effectiveFormId
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.auibar.aris.mobile.data.local.dao.DiseaseDao
import org.auibar.aris.mobile.data.local.dao.FormTemplateDao
import org.auibar.aris.mobile.data.local.dao.GeoDao
import org.auibar.aris.mobile.data.local.entity.GeoEntity
import org.auibar.aris.mobile.data.local.dao.RefDataCacheDao
import org.auibar.aris.mobile.data.local.entity.RefDataCacheEntity
import org.auibar.aris.mobile.data.local.dao.SpeciesDao
import org.auibar.aris.mobile.data.local.entity.FormTemplateEntity
import org.auibar.aris.mobile.data.remote.api.CampaignApi
import org.auibar.aris.mobile.data.remote.api.SubmissionApi
import org.auibar.aris.mobile.data.remote.api.ValidationApi
import org.auibar.aris.mobile.data.repository.CampaignRepository
import org.auibar.aris.mobile.data.repository.FormTemplateRepository
import org.auibar.aris.mobile.data.repository.SubmissionRepository
import org.auibar.aris.mobile.ui.form.engine.AdminFieldView
import org.auibar.aris.mobile.ui.form.engine.AdminLevelConfig
import org.auibar.aris.mobile.ui.form.engine.AdminLocation
import org.auibar.aris.mobile.ui.form.engine.FormDataEncoder
import org.auibar.aris.mobile.ui.form.engine.FormSchemaParser
import org.auibar.aris.mobile.ui.form.engine.FormValidator
import org.auibar.aris.mobile.ui.form.model.FormField
import org.auibar.aris.mobile.ui.form.model.FormFieldType
import org.auibar.aris.mobile.ui.form.model.SelectOption
import org.auibar.aris.mobile.util.TokenManager
import java.util.Locale
import java.util.UUID
import javax.inject.Inject

private const val TAG = "FormFillVM"
private const val ADMIN_API_TIMEOUT_MS = 6_000L

data class FormFillUiState(
    val isLoading: Boolean = true,
    val campaignName: String = "",
    val templateId: String = "",
    val templateName: String = "",
    val fields: List<FormField> = emptyList(),
    val values: Map<String, String> = emptyMap(),
    val errors: Map<String, String> = emptyMap(),
    val speciesOptions: List<SelectOption> = emptyList(),
    val diseaseOptions: List<SelectOption> = emptyList(),
    val countryOptions: List<SelectOption> = emptyList(),
    /** Single country allowed by the user's tenant: preset and read-only (web AdminLocationField) */
    val countryLocked: Boolean = false,
    /** Options of each admin-location level, keyed by AdminLocation.key(fieldKey, level) */
    val adminOptions: Map<String, List<SelectOption>> = emptyMap(),
    /** Admin levels configured per country ISO code (empty list = no configuration) */
    val adminLevelsByCountry: Map<String, List<AdminLevelConfig>> = emptyMap(),
    /** Dynamic options loaded from /ref/{type}/for-select, keyed by masterDataType */
    val masterDataOptions: Map<String, List<SelectOption>> = emptyMap(),
    val gpsLat: Double? = null,
    val gpsLng: Double? = null,
    val gpsAccuracy: Float? = null,
    val photoUri: String? = null,
    val submissionId: String = UUID.randomUUID().toString(),
    /** Correcting a fiche already on the server (returned/rejected): sent with PATCH /data, not queued. */
    val isEdit: Boolean = false,
    val isSending: Boolean = false,
    /** The agent entered something not yet saved: leaving asks first. */
    val hasUnsavedAnswers: Boolean = false,
)

sealed class FormEvent {
    data object DraftSaved : FormEvent()
    data object Submitted : FormEvent()
    data class Error(val message: String) : FormEvent()
}

@HiltViewModel
class FormFillViewModel @Inject constructor(
    savedStateHandle: SavedStateHandle,
    private val campaignRepository: CampaignRepository,
    private val formTemplateRepository: FormTemplateRepository,
    private val submissionRepository: SubmissionRepository,
    private val campaignApi: CampaignApi,
    private val formTemplateDao: FormTemplateDao,
    private val speciesDao: SpeciesDao,
    private val diseaseDao: DiseaseDao,
    private val geoDao: GeoDao,
    private val refDataCacheDao: RefDataCacheDao,
    private val tokenManager: TokenManager,
    private val submissionApi: SubmissionApi,
    private val validationApi: ValidationApi,
) : ViewModel() {

    private val campaignId: String = savedStateHandle["campaignId"] ?: ""
    private val overrideTemplateId: String? = savedStateHandle["templateId"]

    /** Server id of the fiche being corrected (web /collecte/submissions/:id/edit). */
    private val editId: String? = savedStateHandle.get<String>("editId")?.takeIf { it.isNotBlank() }

    /** The fiche as the server has it: answers this form does not show are sent back untouched. */
    private var editOriginal: JsonObject? = null
    private var editInitialValues: Map<String, String> = emptyMap()
    private val parser = FormSchemaParser(tokenManager.language)
    private val validator = FormValidator()

    private val _uiState = MutableStateFlow(FormFillUiState())
    val uiState: StateFlow<FormFillUiState> = _uiState.asStateFlow()

    private val _events = MutableSharedFlow<FormEvent>()
    val events = _events.asSharedFlow()

    init {
        _uiState.value = _uiState.value.copy(isEdit = editId != null)
        loadForm()
    }

    private fun loadForm() {
        viewModelScope.launch {
            try {
                // Correction: the fiche comes from the server (its campaign may no longer be in the local list)
                val editing = editId?.let { validationApi.getSubmission(it) }
                editOriginal = editing?.data
                val campaign = if (editing == null) {
                    campaignRepository.getById(campaignId) ?: throw IllegalStateException("Campaign not found")
                } else {
                    null
                }
                val campaignName = campaign?.name ?: editing?.campaignLabel(tokenManager.language).orEmpty()
                val templateId = overrideTemplateId ?: campaign?.templateId ?: editing?.templateId.orEmpty()

                // Try effective form (base + extensions) first, then base template
                var template: org.auibar.aris.mobile.data.repository.FormTemplate? = null

                // 1. Try effective form (campaign + tenant-scoped extensions)
                val tenantId = tokenManager.tenantId
                if (tenantId != null && campaignId.isNotBlank() && templateId.isNotBlank()) {
                    val effectiveId = effectiveFormId(templateId, campaignId)
                    // Weak signal in the field: don't keep the agent waiting, the saved copy is used instead
                    val effectiveDto = withTimeoutOrNull(ADMIN_API_TIMEOUT_MS) {
                        campaignApi.getEffectiveForm(campaignId, templateId, tenantId)
                    }
                    if (effectiveDto != null) {
                        formTemplateDao.upsertAll(listOf(FormTemplateEntity(
                            id = effectiveId, name = effectiveDto.name, domain = effectiveDto.domain,
                            schema = effectiveDto.schema, uiSchema = effectiveDto.uiSchema,
                            version = effectiveDto.version, syncedAt = System.currentTimeMillis(),
                        )))
                        Log.d(TAG, "Using effective form: $effectiveId")
                    }
                    // Offline: the country's form as saved on the last open or campaign refresh
                    template = formTemplateRepository.getById(effectiveId)
                }

                // 2. Fallback: try local base template, then fetch from API
                if (template == null) {
                    template = formTemplateRepository.getById(templateId)
                    if (template == null && templateId.isNotBlank()) {
                        val dto = withTimeoutOrNull(ADMIN_API_TIMEOUT_MS) { campaignApi.getFormTemplate(templateId) }
                        if (dto != null) {
                            formTemplateDao.upsertAll(listOf(FormTemplateEntity(
                                id = dto.id, name = dto.name, domain = dto.domain,
                                schema = dto.schema, uiSchema = dto.uiSchema,
                                version = dto.version, syncedAt = System.currentTimeMillis(),
                            )))
                            template = formTemplateRepository.getById(templateId)
                        }
                    }
                }

                if (template == null) throw IllegalStateException("Template not found")

                val fields = parser.parse(template.schema, template.uiSchema)
                Log.d(TAG, "Parsed ${fields.size} fields, loading options...")

                // Apply default values for fields that don't have values yet
                val defaultValues = mutableMapOf<String, String>()
                fields.forEach { field ->
                    if (field.defaultValue != null && !_uiState.value.values.containsKey(field.key)) {
                        defaultValues[field.key] = field.defaultValue
                    }
                }
                if (defaultValues.isNotEmpty()) {
                    _uiState.value = _uiState.value.copy(
                        values = _uiState.value.values + defaultValues,
                    )
                    Log.d(TAG, "Applied ${defaultValues.size} default values")
                }

                // Load geo options — try API first, fallback to local Room — limited to the countries
                // of the user's tenant (continental: all, REC: its members, country: itself)
                val allowedCountries = CountryScopeStore.allowedCodes(campaignApi, refDataCacheDao, tokenManager)
                val countries = loadCountries().filter { allowedCountries == null || it.value in allowedCountries }
                val countryLocked = allowedCountries != null && countries.size == 1

                // Load master data options for all unique masterDataTypes in the form
                val masterDataTypes = fields.mapNotNull { it.masterDataType }.distinct()
                val masterDataOptions = scopeCountryOptions(loadMasterDataOptions(masterDataTypes), allowedCountries)

                // Also put species/diseases from master data into the classic fields
                val speciesOptions = masterDataOptions["species"] ?: speciesDao.getAll().map {
                    SelectOption(value = it.id, label = "${it.commonName} (${it.scientificName})")
                }
                val diseaseOptions = masterDataOptions["diseases"] ?: diseaseDao.getAll().map {
                    SelectOption(value = it.id, label = it.name)
                }

                _uiState.value = _uiState.value.copy(
                    isLoading = false,
                    campaignName = campaignName,
                    templateId = template.id,
                    templateName = template.name,
                    fields = fields,
                    speciesOptions = speciesOptions,
                    diseaseOptions = diseaseOptions,
                    countryOptions = countries,
                    countryLocked = countryLocked,
                    masterDataOptions = masterDataOptions,
                )
                if (editing?.data != null) {
                    prefill(editing.data, fields)
                } else if (countryLocked) {
                    presetCountry(fields, countries.single().value)
                }
            } catch (e: Exception) {
                Log.w(TAG, "loadForm failed: ${e.message}")
                _uiState.value = _uiState.value.copy(isLoading = false)
                _events.emit(FormEvent.Error(e.message ?: "Failed to load form"))
            }
        }
    }

    /** Load options from /api/v1/master-data/ref/{type}/for-select, with Room fallback. */
    private suspend fun loadMasterDataOptions(types: List<String>): Map<String, List<SelectOption>> {
        val results = mutableMapOf<String, List<SelectOption>>()
        types.map { type ->
            viewModelScope.async {
                // Try API first
                try {
                    val items = withTimeoutOrNull(ADMIN_API_TIMEOUT_MS) { campaignApi.getRefDataForSelect(type) }.orEmpty()
                    if (items.isNotEmpty()) {
                        val options = items.map { item ->
                            SelectOption(value = item.id, label = item.displayLabel())
                        }
                        // Cache to Room for offline use
                        val cacheEntities = items.mapIndexed { idx, item ->
                            RefDataCacheEntity(
                                type = type,
                                itemId = item.id,
                                label = item.displayLabel(),
                                parentId = null,
                                sortOrder = idx,
                            )
                        }
                        refDataCacheDao.deleteByType(type)
                        refDataCacheDao.upsertAll(cacheEntities)
                        Log.d(TAG, "Ref data $type from API: ${options.size} options (cached)")
                        return@async type to options
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Ref data $type API failed (offline?): ${e.message}")
                }
                // Fallback to Room — try generic cache first (most reliable for all types),
                // then dedicated tables as last resort
                var roomOptions = refDataCacheDao.getByType(type).map {
                    SelectOption(value = it.itemId, label = it.label)
                }
                // If generic cache is empty, try dedicated Room tables
                if (roomOptions.isEmpty()) {
                    roomOptions = when (type) {
                        "species" -> speciesDao.getAll().map {
                            SelectOption(value = it.id, label = "${it.commonName} (${it.scientificName})")
                        }
                        "diseases" -> diseaseDao.getAll().map {
                            SelectOption(value = it.id, label = it.name)
                        }
                        "geo", "countries" -> geoDao.getByLevel("COUNTRY").map {
                            SelectOption(value = it.id, label = it.name)
                        }
                        else -> emptyList()
                    }
                }
                Log.d(TAG, "Ref data $type from Room: ${roomOptions.size} options")
                type to roomOptions
            }
        }.awaitAll().forEach { (type, options) ->
            results[type] = options
        }
        return results
    }

    fun onValueChange(key: String, value: String) {
        val newValues = _uiState.value.values.toMutableMap()
        newValues[key] = value
        _uiState.value = _uiState.value.copy(
            values = newValues,
            errors = _uiState.value.errors - key,
            hasUnsavedAnswers = true,
        )

        // Cascading admin location: "<fieldKey>.level_<n>"
        val (fieldKey, level) = AdminLocation.parseKey(key) ?: return
        val field = _uiState.value.fields.firstOrNull { it.key == fieldKey && it.type == FormFieldType.ADMIN_CASCADER } ?: return
        val options = _uiState.value.adminOptions.toMutableMap()
        field.adminLevels.filter { it > level }.forEach { deeper ->
            newValues.remove(AdminLocation.key(fieldKey, deeper))
            options.remove(AdminLocation.key(fieldKey, deeper))
        }
        _uiState.value = _uiState.value.copy(values = newValues, adminOptions = options)
        if (value.isBlank()) return
        viewModelScope.launch {
            if (level == 0) loadAdminLevels(value)
            val next = adminFieldView(field).levels.firstOrNull { it > level } ?: return@launch
            val countryId = countryIdByCode[newValues[AdminLocation.key(fieldKey, 0)].orEmpty()]
            val parentId = if (level == 0) countryId ?: return@launch else value
            val children = loadGeoChildren(parentId, next, countryId)
            _uiState.value = _uiState.value.copy(
                adminOptions = _uiState.value.adminOptions + (AdminLocation.key(fieldKey, next) to children),
            )
        }
    }

    /** Country select lists from ref data ("geo", "countries") keep only the allowed countries. */
    private fun scopeCountryOptions(
        options: Map<String, List<SelectOption>>,
        allowed: Set<String>?,
    ): Map<String, List<SelectOption>> {
        if (allowed == null) return options
        val isoById = countryIdByCode.entries.associate { (iso, id) -> id to iso }
        return options.mapValues { (type, list) ->
            if (type != "geo" && type != "countries") return@mapValues list
            list.filter { opt ->
                val iso = isoById[opt.value] ?: opt.value.uppercase().takeIf { it in countryIdByCode }
                iso == null || iso in allowed
            }
        }
    }

    /** Country-tenant user: the admin-location fields start on their country, with its first level loaded. */
    private suspend fun presetCountry(fields: List<FormField>, code: String) {
        val adminFields = fields.filter { it.type == FormFieldType.ADMIN_CASCADER && 0 in it.adminLevels }
        if (adminFields.isEmpty()) return
        _uiState.value = _uiState.value.copy(
            values = _uiState.value.values + adminFields.associate { AdminLocation.key(it.key, 0) to code },
        )
        loadAdminLevels(code)
        val countryId = countryIdByCode[code] ?: return
        adminFields.forEach { field ->
            val next = adminFieldView(field).levels.firstOrNull { it > 0 } ?: return@forEach
            val children = loadGeoChildren(countryId, next, countryId)
            _uiState.value = _uiState.value.copy(
                adminOptions = _uiState.value.adminOptions + (AdminLocation.key(field.key, next) to children),
            )
        }
    }

    /** ISO country code -> geo entity id (children are looked up by parent id). */
    private var countryIdByCode: Map<String, String> = emptyMap()

    /** Levels and labels shown for an admin-location field, given the selected country. */
    fun adminFieldView(field: FormField, state: FormFillUiState = _uiState.value): AdminFieldView {
        val country = state.values[AdminLocation.key(field.key, 0)].orEmpty()
        val configured = state.adminLevelsByCountry[country]
        val language = tokenManager.language
        return AdminFieldView(
            levels = AdminLocation.visibleLevels(field.adminLevels, configured),
            labels = configured.orEmpty().mapNotNull { c -> c.label(language)?.let { c.level to it } }.toMap(),
        )
    }

    /** Admin levels of a country: API (cached to Room), Room when offline. */
    private suspend fun loadAdminLevels(countryCode: String) {
        if (_uiState.value.adminLevelsByCountry.containsKey(countryCode)) return
        val remote = withTimeoutOrNull(ADMIN_API_TIMEOUT_MS) { campaignApi.getAdminLevels(countryCode) }
        val levels = if (remote != null) {
            AdminLevelStore.save(refDataCacheDao, countryCode, remote)
            remote
        } else {
            AdminLevelStore.load(refDataCacheDao, countryCode)
        }
        Log.d(TAG, "Admin levels $countryCode: ${levels?.size ?: "unknown"} (remote=${remote != null})")
        // Unknown (offline and never cached): keep the form's levels; not remembered so it is retried
        if (levels != null) {
            _uiState.value = _uiState.value.copy(
                adminLevelsByCountry = _uiState.value.adminLevelsByCountry + (countryCode to levels),
            )
        }
    }

    /**
     * Children of a geo unit: API first (fresh, active divisions only) refreshing the Room cache,
     * Room when offline. For level 2, falls back to all ADMIN2 of the country (broken parentId data).
     */
    private suspend fun loadGeoChildren(parentId: String, level: Int, countryId: String?): List<SelectOption> {
        val remote = withTimeoutOrNull(ADMIN_API_TIMEOUT_MS) { campaignApi.getGeoChildren(parentId) }
        if (!remote.isNullOrEmpty()) {
            val now = System.currentTimeMillis()
            geoDao.upsertAll(remote.map { GeoEntity(it.id, it.displayLabel(), "ADMIN$level", parentId, it.code, now) })
            geoDao.deleteChildrenNotIn(parentId, remote.map { it.id })
            return remote.map { SelectOption(it.id, it.displayLabel()) }.sortedBy { it.label }
        }
        val cached = geoDao.getChildren(parentId).map { SelectOption(it.id, it.name) }
        if (cached.isNotEmpty() || remote == null) return cached
        if (level == 2 && countryId != null) {
            val all = withTimeoutOrNull(ADMIN_API_TIMEOUT_MS) { campaignApi.getGeoUnits("ADMIN2", countryId) }.orEmpty()
            return all.map { SelectOption(it.id, it.displayLabel()) }.sortedBy { it.label }
        }
        return emptyList()
    }

    private suspend fun loadCountries(): List<SelectOption> {
        // Try Room first (offline-first approach — geo data is bulk-synced)
        // Option value = ISO code (same as web level_0); children are looked up via countryIdByCode
        val local = geoDao.getByLevel("COUNTRY").filter { !it.isoCode.isNullOrBlank() }
        if (local.isNotEmpty()) {
            countryIdByCode = local.associate { it.isoCode!!.uppercase() to it.id }
            Log.d(TAG, "Countries from Room: ${local.size}")
            return local.map { SelectOption(value = it.isoCode!!.uppercase(), label = it.name) }
        }
        // Fallback to API if Room is empty (first launch before sync)
        try {
            val items = campaignApi.getGeoUnits("COUNTRY", null)
            if (items.isNotEmpty()) {
                // Cache to Room for next offline use
                val entities = items.map { item ->
                    GeoEntity(id = item.id, name = item.displayLabel(), level = "COUNTRY", parentId = null, isoCode = item.code, syncedAt = System.currentTimeMillis())
                }
                geoDao.upsertAll(entities)
                val withCode = items.filter { !it.code.isNullOrBlank() }
                countryIdByCode = withCode.associate { it.code!!.uppercase() to it.id }
                Log.d(TAG, "Countries from API: ${items.size} (cached to Room)")
                return withCode.map { SelectOption(value = it.code!!.uppercase(), label = it.displayLabel()) }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Countries API failed: ${e.message}")
        }
        return emptyList()
    }

    /** GPS point of one geo-point field (web: { lat, lng } under the field code); also the fiche's GPS. */
    fun onLocationCaptured(fieldKey: String, lat: Double, lng: Double, accuracy: Float) {
        val newValues = _uiState.value.values.toMutableMap()
        newValues[fieldKey] = String.format(Locale.US, "%.6f, %.6f", lat, lng)
        _uiState.value = _uiState.value.copy(
            values = newValues,
            errors = _uiState.value.errors - fieldKey,
            gpsLat = lat, gpsLng = lng, gpsAccuracy = accuracy,
            hasUnsavedAnswers = true,
        )
    }

    /** Photo kept on the phone until the fiche is sent; it is uploaded to the drive just before. */
    fun onPhotoCaptured(fieldKey: String, localPath: String) {
        val newValues = _uiState.value.values.toMutableMap()
        newValues[fieldKey] = FormDataEncoder.LOCAL_FILE_PREFIX + localPath
        _uiState.value = _uiState.value.copy(values = newValues, errors = _uiState.value.errors - fieldKey, photoUri = localPath, hasUnsavedAnswers = true)
    }

    fun saveDraft() {
        viewModelScope.launch {
            val state = _uiState.value
            submissionRepository.saveDraft(
                id = state.submissionId, tenantId = tokenManager.tenantId ?: "",
                campaignId = campaignId, templateId = state.templateId,
                data = buildDataJson(state),
                gpsLat = state.gpsLat, gpsLng = state.gpsLng, gpsAccuracy = state.gpsAccuracy,
            )
            _uiState.value = _uiState.value.copy(hasUnsavedAnswers = false)
            _events.emit(FormEvent.DraftSaved)
        }
    }

    fun submit() {
        viewModelScope.launch {
            val state = _uiState.value
            val validationErrors = validator.validate(state.fields, state.values) { adminFieldView(it, state).levels }
            if (validationErrors.isNotEmpty()) {
                _uiState.value = state.copy(errors = validationErrors.associate { it.field to it.message })
                return@launch
            }
            if (editId != null) {
                sendCorrection(editId, state)
                return@launch
            }
            submissionRepository.submitForm(
                id = state.submissionId, tenantId = tokenManager.tenantId ?: "",
                campaignId = campaignId, templateId = state.templateId,
                data = buildDataJson(state),
                gpsLat = state.gpsLat, gpsLng = state.gpsLng, gpsAccuracy = state.gpsAccuracy,
            )
            _events.emit(FormEvent.Submitted)
        }
    }

    /** Server data → form values (admin-location objects become "<key>.level_<n>"), then reload the cascades. */
    private suspend fun prefill(data: JsonObject, fields: List<FormField>) {
        val adminKeys = fields.filter { it.type == FormFieldType.ADMIN_CASCADER }.map { it.key }.toSet()
        val fieldsByKey = fields.associateBy { it.key }
        val values = mutableMapOf<String, String>()
        data.forEach { (k, v) ->
            if (k.startsWith("__")) return@forEach
            if (k in adminKeys && v is JsonObject) {
                v.forEach { (lk, lv) ->
                    val level = lk.removePrefix("level_").toIntOrNull() ?: return@forEach
                    (lv as? JsonPrimitive)?.content?.takeIf { it.isNotBlank() }?.let { values[AdminLocation.key(k, level)] = it }
                }
            } else {
                values[k] = FormDataEncoder.decode(fieldsByKey[k], v)
            }
        }
        _uiState.value = _uiState.value.copy(values = _uiState.value.values + values)
        editInitialValues = _uiState.value.values

        // Options of each admin level depend on the level above: load them top-down without clearing
        fields.filter { it.type == FormFieldType.ADMIN_CASCADER }.forEach { field ->
            val country = values[AdminLocation.key(field.key, 0)] ?: return@forEach
            loadAdminLevels(country)
            val countryId = countryIdByCode[country]
            var parentId = countryId ?: return@forEach
            for (level in adminFieldView(field).levels.filter { it > 0 }) {
                val children = loadGeoChildren(parentId, level, countryId)
                _uiState.value = _uiState.value.copy(
                    adminOptions = _uiState.value.adminOptions + (AdminLocation.key(field.key, level) to children),
                )
                parentId = values[AdminLocation.key(field.key, level)] ?: break
            }
        }
    }

    /**
     * Web edit page: PATCH /data with the whole fiche. Only answers the agent changed replace the server's,
     * so data this form does not show (extension fields, zone_id, __meta_*) is kept.
     */
    private suspend fun sendCorrection(serverId: String, state: FormFillUiState) {
        _uiState.value = state.copy(isSending = true)
        val edited = Json.parseToJsonElement(buildDataJson(state)) as JsonObject
        val merged = mergeCorrection(editOriginal ?: JsonObject(emptyMap()), edited, editInitialValues, state.values)
        submissionApi.updateData(serverId, merged).fold(
            onSuccess = { _events.emit(FormEvent.Submitted) },
            onFailure = { e -> _events.emit(FormEvent.Error(e.message ?: "Failed to send the correction")) },
        )
        _uiState.value = _uiState.value.copy(isSending = false)
    }

    /**
     * Flat values as strings; each admin-location field as `{ level_0: "BI", level_1: "<uuid>", ... }`
     * (same shape as the web), limited to the levels shown for the selected country.
     */
    private fun buildDataJson(state: FormFillUiState): String {
        val adminFields = state.fields.filter { it.type == FormFieldType.ADMIN_CASCADER }
        val adminKeys = adminFields.map { it.key }.toSet()
        val fieldsByKey = state.fields.associateBy { it.key }
        val entries = mutableMapOf<String, JsonElement>()
        state.values.forEach { (k, v) ->
            if (!k.startsWith("_") && AdminLocation.parseKey(k)?.first !in adminKeys) {
                FormDataEncoder.encode(fieldsByKey[k], v)?.let { entries[k] = it }
            }
        }
        adminFields.forEach { f ->
            AdminLocation.toJson(f.key, state.values, adminFieldView(f, state).levels)?.let { entries[f.key] = it }
        }
        return JsonObject(entries).toString()
    }
}

/**
 * Fiche sent back after a correction: the server copy, with only the answers the agent changed replaced
 * (an admin-location field counts as changed when any of its levels changed).
 */
internal fun mergeCorrection(
    original: JsonObject,
    edited: JsonObject,
    initialValues: Map<String, String>,
    currentValues: Map<String, String>,
): JsonObject {
    val changedFields = (currentValues.keys + initialValues.keys)
        .filter { currentValues[it] != initialValues[it] }
        .map { AdminLocation.parseKey(it)?.first ?: it }
        .toSet()
    return JsonObject(original + edited.filterKeys { it in changedFields })
}
