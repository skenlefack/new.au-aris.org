package org.auibar.aris.mobile.data.repository

import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.runTest
import org.auibar.aris.mobile.data.local.dao.CampaignDao
import org.auibar.aris.mobile.data.local.dao.CampaignTargetDao
import org.auibar.aris.mobile.data.local.dao.SubmissionDao
import org.auibar.aris.mobile.data.local.entity.CampaignEntity
import org.auibar.aris.mobile.data.remote.api.CampaignApi
import org.auibar.aris.mobile.data.remote.dto.CampaignDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class CampaignRepositoryTest {

    private lateinit var campaignDao: CampaignDao
    private lateinit var campaignTargetDao: CampaignTargetDao
    private lateinit var submissionDao: SubmissionDao
    private lateinit var campaignApi: CampaignApi
    private lateinit var repository: CampaignRepository

    @Before
    fun setup() {
        campaignDao = mockk(relaxed = true)
        campaignTargetDao = mockk(relaxed = true)
        submissionDao = mockk(relaxed = true)
        campaignApi = mockk()
        repository = CampaignRepository(campaignDao, campaignTargetDao, submissionDao, campaignApi)
    }

    private fun dto(id: String) = CampaignDto(
        id = id,
        tenantId = "t1",
        name = """{"en":"PPR Campaign","fr":"Campagne PPR"}""",
        domain = "animal_health",
        templateId = "tmpl-2",
        templateIds = listOf("tmpl-2", "tmpl-3"),
        startDate = "2026-11-01T00:00:00.000Z",
        endDate = "2027-03-31T00:00:00.000Z",
        status = "ACTIVE",
    )

    @Test
    fun `getActiveCampaigns returns mapped domain objects`() = runTest {
        val entities = listOf(
            CampaignEntity(
                id = "c1",
                tenantId = "t1",
                name = "FMD Surveillance Q1",
                domain = "animal-health",
                templateId = "tmpl-1",
                startDate = 1700000000000,
                endDate = 1710000000000,
                status = "ACTIVE",
                syncedAt = 1700000000000,
            ),
        )
        coEvery { campaignDao.getActiveCampaigns() } returns flowOf(entities)

        val campaigns = repository.getActiveCampaigns().first()

        assertEquals(1, campaigns.size)
        assertEquals("c1", campaigns[0].id)
        assertEquals("FMD Surveillance Q1", campaigns[0].name)
    }

    @Test
    fun `refreshCampaigns stores the collection campaigns with their primary form`() = runTest {
        coEvery { campaignApi.getActiveCampaigns() } returns listOf(dto("c2"))
        coEvery { campaignDao.getAllIds() } returns emptyList()

        val result = repository.refreshCampaigns()

        assertTrue(result.isSuccess)
        coVerify {
            campaignDao.upsertAll(match { it.size == 1 && it[0].id == "c2" && it[0].templateId == "tmpl-2" && it[0].name == "PPR Campaign" })
        }
    }

    @Test
    fun `campaign leaving the list is removed but its fiches stay queued`() = runTest {
        coEvery { campaignApi.getActiveCampaigns() } returns listOf(dto("c2"))
        coEvery { campaignDao.getAllIds() } returns listOf("c1", "c2")

        repository.refreshCampaigns()

        coVerify { campaignDao.deleteByIds(listOf("c1")) }
        // Fiches parked as REVOKED by older versions go back to the queue
        coVerify { submissionDao.requeueRevoked() }
    }

    @Test
    fun `API error keeps the cached campaigns`() = runTest {
        coEvery { campaignApi.getActiveCampaigns() } throws IllegalStateException("Campaign list → HTTP 502")

        val result = repository.refreshCampaigns()

        assertTrue(result.isFailure)
        coVerify(exactly = 0) { campaignDao.deleteByIds(any()) }
        coVerify(exactly = 0) { campaignDao.upsertAll(any()) }
    }
}
