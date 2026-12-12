package org.auibar.aris.mobile.ui.validation

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.auibar.aris.mobile.data.repository.ReviewDetail
import org.auibar.aris.mobile.data.repository.ValidationRepository
import org.auibar.aris.mobile.util.TokenManager
import javax.inject.Inject

enum class ReviewDecision { VALIDATE, RETURN, REJECT }

data class ReviewDetailUiState(
    val detail: ReviewDetail? = null,
    val isLoading: Boolean = true,
    val errorMessage: String? = null,
    val canValidate: Boolean = false,
    val canRejectOrReturn: Boolean = false,
    /** Can decide but the fiche is their own: the web hides reject/return, we say why. */
    val isOwnFiche: Boolean = false,
    /** The collector can correct and resubmit (web edit page gate). */
    val canCorrect: Boolean = false,
    val pendingDecision: ReviewDecision? = null,
    val isDeciding: Boolean = false,
    val locale: String = "en",
)

@HiltViewModel
class ReviewDetailViewModel @Inject constructor(
    savedStateHandle: SavedStateHandle,
    private val repository: ValidationRepository,
    tokenManager: TokenManager,
) : ViewModel() {

    private val submissionId: String = savedStateHandle["submissionId"] ?: ""

    private val _uiState = MutableStateFlow(ReviewDetailUiState(locale = tokenManager.language))
    val uiState: StateFlow<ReviewDetailUiState> = _uiState.asStateFlow()

    /** Emitted once a decision went through (the screen closes). */
    private val _decided = MutableSharedFlow<ReviewDecision>(extraBufferCapacity = 1)
    val decided: SharedFlow<ReviewDecision> = _decided

    /** Server refusal of a decision (403 role, 404…), shown as is. */
    private val _errors = MutableSharedFlow<String>(extraBufferCapacity = 1)
    val errors: SharedFlow<String> = _errors

    init {
        load()
    }

    fun load() {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            repository.detail(submissionId).fold(
                onSuccess = { d ->
                    val s = d.submission
                    _uiState.update {
                        it.copy(
                            detail = d,
                            isLoading = false,
                            canValidate = repository.canValidate(s),
                            canRejectOrReturn = repository.canRejectOrReturn(s),
                            isOwnFiche = repository.canValidate(s) && !repository.canRejectOrReturn(s),
                            canCorrect = repository.canCorrect(s),
                        )
                    }
                },
                onFailure = { e -> _uiState.update { it.copy(isLoading = false, errorMessage = e.message) } },
            )
        }
    }

    fun ask(decision: ReviewDecision) = _uiState.update { it.copy(pendingDecision = decision) }

    fun dismiss() = _uiState.update { it.copy(pendingDecision = null) }

    fun confirm(reason: String) {
        val decision = _uiState.value.pendingDecision ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(isDeciding = true) }
            val result = when (decision) {
                ReviewDecision.VALIDATE -> repository.validate(submissionId)
                ReviewDecision.RETURN -> repository.returnForCorrection(submissionId, reason)
                ReviewDecision.REJECT -> repository.reject(submissionId, reason)
            }
            _uiState.update { it.copy(isDeciding = false, pendingDecision = null) }
            result.fold(
                onSuccess = { _decided.emit(decision) },
                onFailure = { e -> _errors.emit(e.message ?: "Error") },
            )
        }
    }
}
