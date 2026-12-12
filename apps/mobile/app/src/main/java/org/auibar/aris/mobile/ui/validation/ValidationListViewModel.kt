package org.auibar.aris.mobile.ui.validation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.auibar.aris.mobile.data.remote.api.ReviewScope
import org.auibar.aris.mobile.data.remote.api.ReviewSubmissionDto
import org.auibar.aris.mobile.data.repository.ValidationRepository
import org.auibar.aris.mobile.util.TokenManager
import javax.inject.Inject

/** Same tabs as the web /workflow page; each is one submissions.status value. */
enum class ValidationTab(val status: String) {
    TO_VALIDATE("SUBMITTED"),
    REJECTED("REJECTED"),
    RETURNED("RETURNED"),
    VALIDATED("VALIDATED"),
}

data class ValidationUiState(
    val items: List<ReviewSubmissionDto> = emptyList(),
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val page: Int = 1,
    val total: Int = 0,
    val activeTab: ValidationTab = ValidationTab.TO_VALIDATE,
    val scope: ReviewScope = ReviewScope.ALL,
    val tabCounts: Map<ValidationTab, Int> = emptyMap(),
    val searchQuery: String = "",
    val selectedIds: Set<String> = emptySet(),
    val isBulkRunning: Boolean = false,
    val bulkResult: Pair<Int, Int>? = null,
    val canDecide: Boolean = false,
    val myUserId: String? = null,
    val locale: String = "en",
) {
    val totalPages: Int get() = maxOf(1, (total + PAGE_SIZE - 1) / PAGE_SIZE)

    /** Local search on what the row shows, like the web (campaign, collector, domain, id). */
    val visibleItems: List<ReviewSubmissionDto>
        get() {
            val q = searchQuery.trim().lowercase()
            if (q.isEmpty()) return items
            return items.filter {
                it.campaignLabel(locale).lowercase().contains(q) ||
                    it.submittedByName.orEmpty().lowercase().contains(q) ||
                    it.domain.orEmpty().lowercase().contains(q) ||
                    it.id.lowercase().contains(q)
            }
        }

    /** Bulk validate only on the "To validate" tab (web disables bulk reject/return there). */
    val bulkEnabled: Boolean get() = canDecide && activeTab == ValidationTab.TO_VALIDATE

    companion object {
        const val PAGE_SIZE = 20
    }
}

@HiltViewModel
class ValidationListViewModel @Inject constructor(
    private val repository: ValidationRepository,
    private val tokenManager: TokenManager,
) : ViewModel() {

    private val _uiState = MutableStateFlow(
        ValidationUiState(
            canDecide = repository.canDecide,
            myUserId = repository.myUserId,
            locale = tokenManager.language,
        ),
    )
    val uiState: StateFlow<ValidationUiState> = _uiState.asStateFlow()

    init {
        refresh()
    }

    /** Reload the current page and the tab badges (called on open, on resume and after a decision). */
    fun refresh() {
        loadPage()
        loadCounts()
    }

    private fun loadPage() {
        val state = _uiState.value
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            repository.list(state.activeTab.status, state.scope, state.page, ValidationUiState.PAGE_SIZE).fold(
                onSuccess = { (items, total) ->
                    _uiState.update { s ->
                        s.copy(
                            items = items,
                            total = total,
                            isLoading = false,
                            selectedIds = s.selectedIds.filter { id -> items.any { it.id == id } }.toSet(),
                        )
                    }
                },
                onFailure = { e -> _uiState.update { it.copy(isLoading = false, errorMessage = e.message) } },
            )
        }
    }

    private fun loadCounts() {
        val scope = _uiState.value.scope
        viewModelScope.launch {
            val counts = ValidationTab.entries.mapNotNull { tab ->
                repository.count(tab.status, scope)?.let { tab to it }
            }.toMap()
            _uiState.update { it.copy(tabCounts = counts) }
        }
    }

    fun setActiveTab(tab: ValidationTab) {
        _uiState.update { it.copy(activeTab = tab, page = 1, selectedIds = emptySet()) }
        loadPage()
    }

    fun setScope(scope: ReviewScope) {
        _uiState.update { it.copy(scope = scope, page = 1, selectedIds = emptySet()) }
        refresh()
    }

    fun setSearchQuery(query: String) {
        _uiState.update { it.copy(searchQuery = query) }
    }

    fun nextPage() {
        if (_uiState.value.page < _uiState.value.totalPages) {
            _uiState.update { it.copy(page = it.page + 1) }
            loadPage()
        }
    }

    fun previousPage() {
        if (_uiState.value.page > 1) {
            _uiState.update { it.copy(page = it.page - 1) }
            loadPage()
        }
    }

    fun toggleSelection(id: String) {
        _uiState.update {
            it.copy(selectedIds = if (id in it.selectedIds) it.selectedIds - id else it.selectedIds + id)
        }
    }

    fun selectAll() {
        _uiState.update { s -> s.copy(selectedIds = s.visibleItems.filter { repository.canValidate(it) }.map { it.id }.toSet()) }
    }

    fun clearSelection() {
        _uiState.update { it.copy(selectedIds = emptySet()) }
    }

    fun validateSelected() {
        val ids = _uiState.value.selectedIds.toList()
        if (ids.isEmpty()) return
        viewModelScope.launch {
            _uiState.update { it.copy(isBulkRunning = true) }
            val result = repository.validateAll(ids)
            _uiState.update {
                it.copy(isBulkRunning = false, selectedIds = emptySet(), bulkResult = result.succeeded to result.failed.size)
            }
            refresh()
        }
    }

    fun dismissBulkResult() {
        _uiState.update { it.copy(bulkResult = null) }
    }
}
