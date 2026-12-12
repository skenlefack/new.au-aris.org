package org.auibar.aris.mobile.ui.validation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.auibar.aris.mobile.data.remote.api.ReviewScope
import org.auibar.aris.mobile.data.repository.ValidationRepository
import javax.inject.Inject

/**
 * Fiches waiting for me, on the Validation tab — the web sidebar badge:
 * GET /collecte/submissions?status=SUBMITTED&scope=toReview&agent=me&limit=1, every 2 minutes.
 */
@HiltViewModel
class ReviewBadgeViewModel @Inject constructor(
    private val repository: ValidationRepository,
) : ViewModel() {

    private val _pending = MutableStateFlow(0)
    val pending: StateFlow<Int> = _pending.asStateFlow()

    init {
        viewModelScope.launch {
            while (true) {
                if (repository.canDecide && repository.myUserId != null) {
                    repository.count(ValidationRepository.SUBMITTED, ReviewScope.TO_REVIEW)?.let { _pending.value = it }
                } else {
                    _pending.value = 0
                }
                delay(POLL_INTERVAL_MS)
            }
        }
    }

    private companion object {
        const val POLL_INTERVAL_MS = 120_000L
    }
}
