package org.auibar.aris.mobile.data.local.migrations

import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

/**
 * Migration v13 → v14 : fiches are sent with POST /collecte/submissions like the web.
 * - serverId: id the server gave the fiche (needed to follow, correct and resubmit it)
 * - duplicateReason: the agent's reason to send a probable duplicate anyway (409 DUPLICATE_SUSPECTED)
 * - notifications.link: web link of a server notification (opens the fiche / the validation queue)
 */
val MIGRATION_13_14 = object : Migration(13, 14) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL("ALTER TABLE submissions ADD COLUMN serverId TEXT DEFAULT NULL")
        db.execSQL("ALTER TABLE submissions ADD COLUMN duplicateReason TEXT DEFAULT NULL")
        db.execSQL("CREATE INDEX IF NOT EXISTS index_submissions_serverId ON submissions(serverId)")
        db.execSQL("ALTER TABLE notifications ADD COLUMN link TEXT DEFAULT NULL")
    }
}
