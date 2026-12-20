package com.payverify.forwarder.data

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface SmsDao {
    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertIgnore(sms: SmsEntity): Long

    @Query("SELECT * FROM sms_queue ORDER BY timestamp DESC LIMIT 100")
    fun observeRecent(): Flow<List<SmsEntity>>

    @Query("SELECT * FROM sms_queue WHERE status = 'PENDING' ORDER BY timestamp ASC")
    suspend fun getPending(): List<SmsEntity>

    @Query("UPDATE sms_queue SET status = 'PENDING', lastError = NULL WHERE status = 'FAILED'")
    suspend fun requeueFailed()

    @Query("UPDATE sms_queue SET status = :status, attempts = attempts + 1, lastError = :error, serverSummary = :summary WHERE id = :id")
    suspend fun markResult(id: Long, status: String, error: String?, summary: String?)

    @Query("SELECT COUNT(*) FROM sms_queue WHERE status = 'PENDING'")
    suspend fun pendingCount(): Int
}
