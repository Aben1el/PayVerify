package com.payverify.forwarder.worker

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.payverify.forwarder.data.AppDatabase
import com.payverify.forwarder.data.SettingsStore
import com.payverify.forwarder.data.SyncStatus
import com.payverify.forwarder.network.PayVerifyApi
import com.payverify.forwarder.network.SmsPayload
import java.util.concurrent.TimeUnit

class SmsUploadWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val settings = SettingsStore(applicationContext)
        if (!settings.isConfigured()) {
            return Result.success()
        }

        val dao = AppDatabase.getInstance(applicationContext).smsDao()
        val pending = dao.getPending()
        if (pending.isEmpty()) {
            return Result.success()
        }

        val api = try {
            PayVerifyApi.create(settings.serverUrl)
        } catch (e: Exception) {
            settings.lastStatus = "Invalid server URL: ${e.message}"
            return Result.failure()
        }

        var needsRetry = false
        for (item in pending) {
            try {
                val res = api.uploadSms(
                    deviceKey = settings.deviceKey,
                    deviceId = settings.deviceId,
                    payload = SmsPayload(
                        sender = item.sender,
                        body = item.body,
                        timestamp = item.timestamp
                    )
                )
                if (res.isSuccessful) {
                    val body = res.body()
                    val summary = when {
                        body?.duplicate == true && body.txn_id != null ->
                            "Duplicate · ${body.provider ?: ""} ${body.amount ?: ""} · ${body.txn_id}".trim()
                        body?.duplicate == true -> "Duplicate (already on server)"
                        body?.parsed == true -> "${body.provider ?: ""} ${body.amount ?: ""} · ${body.txn_id ?: ""}".trim()
                        else -> "Stored (ignored or unparsed)"
                    }
                    dao.markResult(item.id, SyncStatus.SENT, null, summary)
                    settings.lastHeartbeatAt = System.currentTimeMillis()
                    settings.lastStatus = "Connected"
                } else if (res.code() in 400..499 && res.code() != 429) {
                    dao.markResult(
                        item.id,
                        SyncStatus.FAILED,
                        "HTTP ${res.code()} rejected",
                        null
                    )
                    if (res.code() == 401) {
                        settings.lastStatus = "Invalid device key (401)"
                    } else if (res.code() == 403) {
                        settings.lastStatus = "Blocked (403): project suspended or device ID not allowed"
                    }
                } else {
                    dao.markResult(
                        item.id,
                        SyncStatus.PENDING,
                        "HTTP ${res.code()} — retrying",
                        null
                    )
                    needsRetry = true
                }
            } catch (e: Exception) {
                dao.markResult(
                    item.id,
                    SyncStatus.PENDING,
                    e.message ?: "Network error",
                    null
                )
                needsRetry = true
            }
        }

        return if (needsRetry) Result.retry() else Result.success()
    }

    companion object {
        private const val WORK_NAME = "payverify_sms_upload_queue"

        fun enqueue(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val req = OneTimeWorkRequestBuilder<SmsUploadWorker>()
                .setConstraints(constraints)
                .setBackoffCriteria(
                    BackoffPolicy.EXPONENTIAL,
                    15,
                    TimeUnit.SECONDS
                )
                .build()

            WorkManager.getInstance(context.applicationContext)
                .enqueueUniqueWork(WORK_NAME, ExistingWorkPolicy.APPEND_OR_REPLACE, req)
        }
    }
}
