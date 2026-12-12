package org.auibar.aris.mobile.data.local.migrations

import androidx.room.testing.MigrationTestHelper
import androidx.sqlite.db.framework.FrameworkSQLiteOpenHelperFactory
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.auibar.aris.mobile.data.local.ArisDatabase
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue

/**
 * v13 → v14 must keep the agents' unsent fiches: the database falls back to a destructive migration
 * when a migration fails, which would wipe them.
 */
@RunWith(AndroidJUnit4::class)
class Migration13To14Test {

    private val testDb = "migration-13-14-test"

    @get:Rule
    val helper = MigrationTestHelper(
        InstrumentationRegistry.getInstrumentation(),
        ArisDatabase::class.java.canonicalName!!,
        FrameworkSQLiteOpenHelperFactory(),
    )

    @Test
    fun migrate_13_to_14_keeps_pending_fiches_and_notifications() {
        helper.createDatabase(testDb, 13).apply {
            execSQL("""
                INSERT INTO submissions (id, tenantId, campaignId, templateId, data, offlineCreatedAt, syncStatus, workflowLevel)
                VALUES ('s1', 't1', 'c1', 'tpl1', '{"species":"goat"}', 1000, 'PENDING', 0)
            """.trimIndent())
            execSQL("""
                INSERT INTO submissions (id, tenantId, campaignId, templateId, data, offlineCreatedAt, syncStatus, workflowLevel)
                VALUES ('s2', 't1', 'c1', 'tpl1', '{}', 2000, 'REVOKED', 0)
            """.trimIndent())
            execSQL("""
                INSERT INTO notifications (id, tenantId, title, body, type, isRead, createdAt)
                VALUES ('n1', 't1', 'Hello', 'Body', 'notification', 0, 1000)
            """.trimIndent())
            close()
        }

        val db = helper.runMigrationsAndValidate(testDb, 14, true, MIGRATION_13_14)

        db.query("SELECT data, syncStatus, serverId, duplicateReason FROM submissions WHERE id = 's1'").use { c ->
            assertTrue(c.moveToFirst())
            assertEquals("{\"species\":\"goat\"}", c.getString(0))
            assertEquals("PENDING", c.getString(1))
            assertTrue(c.isNull(2))
            assertTrue(c.isNull(3))
        }
        db.query("SELECT COUNT(*) FROM submissions").use { c ->
            c.moveToFirst()
            assertEquals(2, c.getInt(0))
        }
        db.query("SELECT title, link FROM notifications WHERE id = 'n1'").use { c ->
            assertTrue(c.moveToFirst())
            assertEquals("Hello", c.getString(0))
            assertTrue(c.isNull(1))
        }
    }
}
