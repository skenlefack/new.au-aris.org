package org.auibar.aris.mobile.data.repository

import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonPrimitive
import org.auibar.aris.mobile.data.local.dao.SubmissionDao
import org.auibar.aris.mobile.data.local.entity.SubmissionEntity
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.auibar.aris.mobile.data.remote.api.CreateSubmissionResult
import org.auibar.aris.mobile.data.remote.api.DriveApi
import org.auibar.aris.mobile.data.remote.api.SubmissionApi
import org.auibar.aris.mobile.data.remote.dto.CreateSubmissionBody
import org.auibar.aris.mobile.util.TokenManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Queue → POST /collecte/submissions, one fiche at a time, as the web sends them. */
class SyncRepositoryTest {

    private lateinit var submissionApi: SubmissionApi
    private lateinit var submissionDao: SubmissionDao
    private lateinit var tokenManager: TokenManager
    private lateinit var driveApi: DriveApi
    private lateinit var repository: SyncRepository
    private val sent = mutableListOf<CreateSubmissionBody>()

    private fun fiche(id: String, data: String = """{"species":"bovine","count":"3"}""", duplicateReason: String? = null) =
        SubmissionEntity(
            id = id, tenantId = "t1", campaignId = "11111111-1111-1111-1111-111111111111", templateId = "tmpl1",
            data = data, gpsLat = -1.28, gpsLng = 36.82, gpsAccuracy = 5f, offlineCreatedAt = 1_765_000_000_000,
            syncedAt = null, syncStatus = "PENDING", serverErrors = null, duplicateReason = duplicateReason,
        )

    @Before
    fun setup() {
        submissionApi = mockk()
        submissionDao = mockk(relaxed = true)
        tokenManager = mockk(relaxed = true)
        every { tokenManager.deviceId } returns "device-1"
        driveApi = mockk()
        repository = SyncRepository(submissionApi, submissionDao, tokenManager, driveApi)
        sent.clear()
    }

    private fun answer(vararg results: CreateSubmissionResult) {
        val queue = ArrayDeque(results.toList())
        coEvery { submissionApi.create(capture(sent)) } answers { queue.removeFirst() }
    }

    @Test
    fun `body carries the stable clientKey, data object and ISO date`() = runTest {
        coEvery { submissionDao.getPendingSync() } returns listOf(fiche("0f8fad5b-d9cb-469f-a165-70867728950e"))
        answer(CreateSubmissionResult.Created("srv-1", false))

        repository.performSync()

        val body = sent.single()
        assertEquals("0f8fad5bd9cb469fa16570867728950e", body.clientKey)
        assertEquals("11111111-1111-1111-1111-111111111111", body.campaignId)
        assertEquals("bovine", body.data["species"]!!.jsonPrimitive.content)
        assertEquals("2025-12-06T05:46:40Z", body.offlineCreatedAt)
        assertEquals("device-1", body.deviceId)
        assertNull(body.duplicateOverride)
    }

    @Test
    fun `back online, parallel workers send each fiche once`() = runTest {
        // Room: a fiche leaves the queue once marked sent
        val queued = mutableListOf(fiche("s-1"))
        coEvery { submissionDao.getPendingSync() } answers { queued.toList() }
        coEvery { submissionDao.markSent("s-1", any(), any()) } answers { queued.clear() }
        coEvery { submissionApi.create(capture(sent)) } coAnswers {
            kotlinx.coroutines.delay(50)
            CreateSubmissionResult.Created("srv-1", false)
        }

        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
            List(3) { async { repository.performSync() } }.awaitAll()
        }

        assertEquals(1, sent.size)
    }

    @Test
    fun `sending the same fiche twice uses the same clientKey`() = runTest {
        coEvery { submissionDao.getPendingSync() } returns listOf(fiche("s-1"))
        answer(CreateSubmissionResult.Retry("timeout"), CreateSubmissionResult.Created("srv-1", true))

        repository.performSync()
        repository.performSync()

        assertEquals(2, sent.size)
        assertEquals(sent[0].clientKey, sent[1].clientKey)
        coVerify { submissionDao.markSent("s-1", "srv-1", any()) }
    }

    @Test
    fun `created fiche is marked sent with the server id`() = runTest {
        coEvery { submissionDao.getPendingSync() } returns listOf(fiche("s-1"), fiche("s-2"))
        answer(CreateSubmissionResult.Created("srv-1", false), CreateSubmissionResult.Created("srv-2", false))

        val result = repository.performSync()

        assertEquals(2, result.getOrNull()?.accepted)
        coVerify { submissionDao.markSent("s-1", "srv-1", any()) }
        coVerify { submissionDao.markSent("s-2", "srv-2", any()) }
        verify { tokenManager.lastSyncAt = any() }
    }

    @Test
    fun `probable duplicate waits for the agent`() = runTest {
        coEvery { submissionDao.getPendingSync() } returns listOf(fiche("s-1"))
        answer(CreateSubmissionResult.DuplicateSuspected("Similar fiches already exist", JsonArray(emptyList())))

        val result = repository.performSync()

        assertEquals(1, result.getOrNull()?.duplicates)
        coVerify { submissionDao.markDuplicate("s-1", "Similar fiches already exist", "[]") }
    }

    @Test
    fun `confirmed duplicate is sent with the reason`() = runTest {
        coEvery { submissionDao.getPendingSync() } returns listOf(fiche("s-1", duplicateReason = "Second herd, same village"))
        answer(CreateSubmissionResult.Created("srv-1", false))

        repository.performSync()

        assertEquals("Second herd, same village", sent.single().duplicateOverride?.reason)
    }

    @Test
    fun `refused fiche keeps the server message and the others still go`() = runTest {
        coEvery { submissionDao.getPendingSync() } returns listOf(fiche("s-1"), fiche("s-2"))
        answer(
            CreateSubmissionResult.Refused(400, "Campaign has ended."),
            CreateSubmissionResult.Created("srv-2", false),
        )

        val result = repository.performSync()

        assertEquals(1, result.getOrNull()?.rejected)
        coVerify { submissionDao.updateSyncError("s-1", "FAILED", "Campaign has ended.") }
        coVerify { submissionDao.markSent("s-2", "srv-2", any()) }
    }

    @Test
    fun `offline stops the run and leaves the rest queued`() = runTest {
        coEvery { submissionDao.getPendingSync() } returns listOf(fiche("s-1"), fiche("s-2"))
        answer(CreateSubmissionResult.Retry("Connection reset"))

        val result = repository.performSync()

        assertTrue(result.isFailure)
        assertEquals(1, sent.size)
        coVerify(exactly = 0) { submissionDao.markSent(any(), any(), any()) }
        coVerify(exactly = 0) { submissionDao.updateSyncError(any(), any(), any()) }
        verify(exactly = 0) { tokenManager.lastSyncAt = any() }
    }

    @Test
    fun `invalid local JSON is marked failed and not sent`() = runTest {
        coEvery { submissionDao.getPendingSync() } returns listOf(fiche("bad", data = "not json"))

        val result = repository.performSync()

        assertTrue(result.isSuccess)
        assertTrue(sent.isEmpty())
        coVerify { submissionDao.updateSyncError("bad", "FAILED", any()) }
    }

    @Test
    fun `offline photo is uploaded first and the fiche carries the file object`() = runTest {
        val photo = java.io.File.createTempFile("photo_", ".jpg").apply { writeBytes(byteArrayOf(1, 2, 3)) }
        coEvery { submissionDao.getPendingSync() } returns listOf(
            fiche("s-1", data = """{"species":"goat","herd_photo":"local:${photo.absolutePath.replace("\\", "/")}"}"""),
        )
        val uploaded = JsonObject(mapOf("id" to JsonPrimitive("d1"), "url" to JsonPrimitive("https://drive/p.jpg")))
        coEvery { driveApi.uploadFormFile(any(), "image/jpeg", "herd_photo") } returns uploaded
        answer(CreateSubmissionResult.Created("srv-1", false))

        repository.performSync()

        assertEquals(uploaded, sent.single().data["herd_photo"])
        // saved on the phone so a retry does not upload it again, local copy removed
        coVerify { submissionDao.updateData("s-1", match { it.contains("https://drive/p.jpg") && !it.contains("local:") }) }
        assertTrue(!photo.exists())
    }

    @Test
    fun `photo upload failure keeps the fiche queued`() = runTest {
        val photo = java.io.File.createTempFile("photo_", ".jpg").apply { writeBytes(byteArrayOf(1)) }
        coEvery { submissionDao.getPendingSync() } returns listOf(
            fiche("s-1", data = """{"herd_photo":"local:${photo.absolutePath.replace("\\", "/")}"}"""),
        )
        coEvery { driveApi.uploadFormFile(any(), any(), any()) } throws java.io.IOException("offline")

        val result = repository.performSync()

        assertTrue(result.isFailure)
        assertTrue(sent.isEmpty())
        assertTrue(photo.exists())
        photo.delete()
    }

    @Test
    fun `empty queue sends nothing`() = runTest {
        coEvery { submissionDao.getPendingSync() } returns emptyList()

        assertTrue(repository.performSync().isSuccess)
        coVerify(exactly = 0) { submissionApi.create(any()) }
    }
}
