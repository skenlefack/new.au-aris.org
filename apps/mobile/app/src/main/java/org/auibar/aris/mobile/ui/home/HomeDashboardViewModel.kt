package org.auibar.aris.mobile.ui.home

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import org.auibar.aris.mobile.data.remote.dto.MobileOverview
import org.auibar.aris.mobile.data.repository.MobileOverviewRepository
import org.auibar.aris.mobile.data.repository.SubmissionRepository
import org.auibar.aris.mobile.data.repository.ValidationRepository
import org.auibar.aris.mobile.util.ConnectivityObserver
import org.auibar.aris.mobile.util.TokenManager
import javax.inject.Inject

data class HomeDashboardUiState(
    /** Last dashboard received (from Room when offline); null until the first download */
    val overview: MobileOverview? = null,
    val fetchedAt: Long? = null,
    val isRefreshing: Boolean = false,
    val refreshFailed: Boolean = false,
    val isOnline: Boolean = true,
    /** Fiches saved on this phone and not yet sent */
    val pendingLocal: Int = 0,
    val firstName: String = "",
    val canValidate: Boolean = false,
)

@HiltViewModel
class HomeDashboardViewModel @Inject constructor(
    private val repository: MobileOverviewRepository,
    submissionRepository: SubmissionRepository,
    connectivityObserver: ConnectivityObserver,
    tokenManager: TokenManager,
) : ViewModel() {

    private val refreshing = MutableStateFlow(false)
    private val refreshFailed = MutableStateFlow(false)

    private val firstName = tokenManager.userFullName.orEmpty().trim().substringBefore(' ')
    private val canValidate = tokenManager.userRole?.uppercase() in ValidationRepository.DECISION_ROLES

    val uiState: StateFlow<HomeDashboardUiState> = combine(
        repository.observe(),
        submissionRepository.getPendingCount(),
        connectivityObserver.isOnline,
        refreshing,
        refreshFailed,
    ) { cached, pending, online, isRefreshing, failed ->
        HomeDashboardUiState(
            overview = cached?.overview,
            fetchedAt = cached?.fetchedAt,
            isRefreshing = isRefreshing,
            refreshFailed = failed,
            isOnline = online,
            pendingLocal = pending,
            firstName = firstName,
            canValidate = canValidate,
        )
    }.stateIn(
        viewModelScope,
        SharingStarted.WhileSubscribed(5_000),
        HomeDashboardUiState(firstName = firstName, canValidate = canValidate, isRefreshing = true),
    )

    init {
        refresh()
        // Back online: bring the figures up to date without waiting for a pull-to-refresh
        viewModelScope.launch {
            connectivityObserver.isOnline.distinctUntilChanged().drop(1).filter { it }.collect { refresh() }
        }
    }

    fun refresh() {
        if (refreshing.value) return
        viewModelScope.launch {
            refreshing.value = true
            refreshFailed.value = repository.refresh().isFailure
            refreshing.value = false
        }
    }
}
