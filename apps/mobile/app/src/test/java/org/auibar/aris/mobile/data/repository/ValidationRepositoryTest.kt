package org.auibar.aris.mobile.data.repository

import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.auibar.aris.mobile.data.local.dao.GeoDao
import org.auibar.aris.mobile.data.local.entity.GeoEntity
import org.auibar.aris.mobile.data.remote.api.CampaignApi
import org.auibar.aris.mobile.data.remote.api.RefDataSelectItem
import org.auibar.aris.mobile.data.remote.api.ReviewSubmissionDto
import org.auibar.aris.mobile.data.remote.api.ValidationApi
import org.auibar.aris.mobile.data.remote.api.ValidationApiException
import org.auibar.aris.mobile.data.remote.dto.FormTemplateDto
import org.auibar.aris.mobile.util.TokenManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class ValidationRepositoryTest {

    private lateinit var api: ValidationApi
    private lateinit var campaignApi: CampaignApi
    private lateinit var geoDao: GeoDao
    private lateinit var tokenManager: TokenManager
    private lateinit var repo: ValidationRepository

    private fun fiche(status: String = "SUBMITTED", by: String = "collector-1") =
        ReviewSubmissionDto(id = "f1", status = status, submittedBy = by)

    @Before
    fun setup() {
        api = mockk(relaxed = true)
        campaignApi = mockk(relaxed = true)
        geoDao = mockk(relaxed = true)
        tokenManager = mockk(relaxed = true)
        every { tokenManager.userId } returns "me-1"
        every { tokenManager.userRole } returns "DATA_STEWARD"
        repo = ValidationRepository(api, campaignApi, geoDao, tokenManager)
    }

    @Test
    fun `only the roles the server accepts can decide`() {
        for (role in listOf("SUPER_ADMIN", "CONTINENTAL_ADMIN", "REC_ADMIN", "NATIONAL_ADMIN", "DATA_STEWARD")) {
            every { tokenManager.userRole } returns role
            assertTrue(role, repo.canValidate(fiche()))
        }
        for (role in listOf("FIELD_AGENT", "ANALYST", "DECISION_MAKER", "WAHIS_FOCAL_POINT", null)) {
            every { tokenManager.userRole } returns role
            assertFalse("$role", repo.canValidate(fiche()))
        }
    }

    @Test
    fun `only a submitted fiche can be decided`() {
        assertTrue(repo.canValidate(fiche("SUBMITTED")))
        for (s in listOf("VALIDATED", "REJECTED", "RETURNED")) assertFalse(s, repo.canValidate(fiche(s)))
    }

    @Test
    fun `own fiche can be validated but not rejected or returned`() {
        val mine = fiche(by = "me-1")
        assertTrue(repo.canValidate(mine))
        assertFalse(repo.canRejectOrReturn(mine))
        assertTrue(repo.canRejectOrReturn(fiche(by = "collector-1")))
    }

    @Test
    fun `collector can correct own fiche while submitted, returned or rejected`() {
        val mine = ReviewSubmissionDto(id = "f1", campaignId = "c1", submittedBy = "me-1", status = "RETURNED")
        assertTrue(repo.canCorrect(mine))
        assertTrue(repo.canCorrect(mine.copy(status = "REJECTED")))
        assertTrue(repo.canCorrect(mine.copy(status = "SUBMITTED")))
        assertFalse(repo.canCorrect(mine.copy(status = "VALIDATED")))
        assertFalse(repo.canCorrect(mine.copy(submittedBy = "someone-else")))
    }

    @Test
    fun `reject and return need a reason`() = runTest {
        assertTrue(repo.reject("f1", "  ").isFailure)
        assertTrue(repo.returnForCorrection("f1", "").isFailure)
        coVerify(exactly = 0) { api.setStatus(any(), any(), any()) }

        assertTrue(repo.returnForCorrection("f1", " GPS missing ").isSuccess)
        coVerify { api.setStatus("f1", "RETURNED", "GPS missing") }
        repo.reject("f1", "Wrong campaign")
        coVerify { api.setStatus("f1", "REJECTED", "Wrong campaign") }
        repo.validate("f1")
        coVerify { api.setStatus("f1", "VALIDATED", null) }
    }

    @Test
    fun `bulk validate counts what went through`() = runTest {
        coEvery { api.setStatus("f2", "VALIDATED", null) } throws ValidationApiException(403, "Not authorized")

        val result = repo.validateAll(listOf("f1", "f2", "f3"))

        assertEquals(2, result.succeeded)
        assertEquals(1, result.failed.size)
    }

    @Test
    fun `answers are shown with the form labels and readable values`() = runTest {
        val schema = """{"sections":[{"id":"s1","name":{"en":"Herd","fr":"Troupeau"},"order":0,"fields":[
            {"id":"a","code":"admin_location","type":"admin-location","label":{"en":"Location"},"order":0},
            {"id":"b","code":"production_system","type":"select","label":{"en":"Production system"},"order":1,
             "properties":{"options":[{"value":"pastoral","label":{"en":"Pastoral"}}]}},
            {"id":"c","code":"species","type":"master-data-select","label":{"en":"Species"},"order":2,
             "properties":{"masterDataType":"species"}},
            {"id":"d","code":"goats_count","type":"number","label":{"en":"Goats"},"order":3}
        ]}]}"""
        coEvery { api.getSubmission("f1") } returns ReviewSubmissionDto(
            id = "f1", templateId = "tpl-1",
            data = Json.parseToJsonElement(
                """{"admin_location":{"level_0":"BI","level_1":"g1","level_2":"g2"},"production_system":"pastoral",
                    "species":"sp-goat","goats_count":"12","__meta_species":{"x":1},"note":"old field"}""",
            ).jsonObject,
        )
        coEvery { api.reviewHistory("f1") } returns emptyList()
        coEvery { campaignApi.getFormTemplate("tpl-1") } returns FormTemplateDto("tpl-1", "DM", "health", schema, "{}", 1)
        coEvery { campaignApi.getRefDataForSelect("species") } returns listOf(RefDataSelectItem(id = "sp-goat", labelEn = "Goat"))
        coEvery { geoDao.getById("g1") } returns GeoEntity(id = "g1", name = "Bujumbura", level = "ADMIN1", parentId = null, isoCode = null, syncedAt = 0)
        coEvery { geoDao.getById("g2") } returns null
        coEvery { campaignApi.getGeoUnit("g2") } returns RefDataSelectItem(id = "g2", labelEn = "Mukaza")

        val fields = repo.detail("f1").getOrThrow().fields.associate { it.label to it.value }

        assertEquals("BI / Bujumbura / Mukaza", fields["Location"])
        assertEquals("Pastoral", fields["Production system"])
        assertEquals("Goat", fields["Species"])
        assertEquals("12", fields["Goats"])
        assertEquals("old field", fields["note"])
        assertFalse("__meta_* keys are web-internal", fields.keys.any { it.startsWith("__") })
    }
}
