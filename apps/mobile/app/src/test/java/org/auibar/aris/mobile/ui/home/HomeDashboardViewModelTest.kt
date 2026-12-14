package org.auibar.aris.mobile.ui.home

import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.auibar.aris.mobile.data.remote.dto.MobileOverview
import org.auibar.aris.mobile.data.remote.dto.OverviewKpis
import org.auibar.aris.mobile.data.repository.CachedOverview
import org.auibar.aris.mobile.data.repository.MobileOverviewRepository
import org.auibar.aris.mobile.data.repository.SubmissionRepository
import org.auibar.aris.mobile.util.ConnectivityObserver
import org.auibar.aris.mobile.util.TokenManager
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class HomeDashboardViewModelTest {

    private val testDispatcher = StandardTestDispatcher()
    private lateinit var repository: MobileOverviewRepository
    private lateinit var submissionRepository: SubmissionRepository
    private lateinit var connectivity: ConnectivityObserver
    private lateinit var tokenManager: TokenManager
    private val online = MutableStateFlow(true)
    private val cached = MutableStateFlow<CachedOverview?>(null)

    @Before
    fun setup() {
        Dispatchers.setMain(testDispatcher)
        repository = mockk(relaxed = true)
        submissionRepository = mockk(relaxed = true)
        connectivity = mockk(relaxed = true)
        tokenManager = mockk(relaxed = true)

        every { repository.observe() } returns cached
        coEvery { repository.refresh() } returns Result.success(MobileOverview())
        every { submissionRepository.getPendingCount() } returns flowOf(3)
        every { connectivity.isOnline } returns online
        every { tokenManager.userFullName } returns "Amira Hassan"
        every { tokenManager.userRole } returns "NATIONAL_ADMIN"
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun viewModel() = HomeDashboardViewModel(repository, submissionRepository, connectivity, tokenManager)

    @Test
    fun `shows the cached dashboard, the outbox and the user's first name`() = runTest {
        cached.value = CachedOverview(MobileOverview(kpis = OverviewKpis(submissionsTotal = 42)), fetchedAt = 1L)
        val vm = viewModel()
        backgroundScope.launch(testDispatcher) { vm.uiState.collect {} }
        advanceUntilIdle()

        val state = vm.uiState.value
        assertEquals(42, state.overview?.kpis?.submissionsTotal)
        assertEquals(3, state.pendingLocal)
        assertEquals("Amira", state.firstName)
        assertTrue(state.canValidate)
        assertFalse(state.isRefreshing)
    }

    @Test
    fun `a failed refresh is flagged and keeps the previous figures`() = runTest {
        coEvery { repository.refresh() } returns Result.failure(RuntimeException("offline"))
        cached.value = CachedOverview(MobileOverview(), fetchedAt = 1L)
        val vm = viewModel()
        backgroundScope.launch(testDispatcher) { vm.uiState.collect {} }
        advanceUntilIdle()

        assertTrue(vm.uiState.value.refreshFailed)
        assertEquals(1L, vm.uiState.value.fetchedAt)
    }

    @Test
    fun `no dashboard yet before the first download`() = runTest {
        val vm = viewModel()
        backgroundScope.launch(testDispatcher) { vm.uiState.collect {} }
        advanceUntilIdle()

        assertNull(vm.uiState.value.overview)
    }

    @Test
    fun `field agents do not get the validate action`() = runTest {
        every { tokenManager.userRole } returns "FIELD_AGENT"
        val vm = viewModel()
        backgroundScope.launch(testDispatcher) { vm.uiState.collect {} }
        advanceUntilIdle()

        assertFalse(vm.uiState.value.canValidate)
    }

    @Test
    fun `coming back online refreshes the dashboard`() = runTest {
        online.value = false
        val vm = viewModel()
        backgroundScope.launch(testDispatcher) { vm.uiState.collect {} }
        advanceUntilIdle()

        online.value = true
        advanceUntilIdle()

        coVerify(exactly = 2) { repository.refresh() }
    }
}
