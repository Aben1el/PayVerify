package com.payverify.forwarder.data

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

object SyncStatus {
    const val PENDING = "PENDING"
    const val SENT = "SENT"
    const val FAILED = "FAILED"
}

@Entity(
    tableName = "sms_queue",
    indices = [Index(value = ["dedupeKey"], unique = true)]
)
data class SmsEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val dedupeKey: String,
    val sender: String,
    val body: String,
    val timestamp: Long,
    val status: String = SyncStatus.PENDING,
    val attempts: Int = 0,
    val lastError: String? = null,
    val serverSummary: String? = null,
    val createdAt: Long = System.currentTimeMillis()
)
