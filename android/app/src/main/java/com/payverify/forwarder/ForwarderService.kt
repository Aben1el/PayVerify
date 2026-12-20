package com.payverify.forwarder

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.payverify.forwarder.data.AppDatabase
import com.payverify.forwarder.data.SettingsStore
import com.payverify.forwarder.network.PayVerifyApi
import com.payverify.forwarder.worker.SmsUploadWorker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

class ForwarderService : Service() {
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
        startForeground(NOTIFICATION_ID, buildNotification("Listening for payment SMS"))
        serviceScope.launch {
            while (isActive) {
                val settings = SettingsStore(this@ForwarderService)
                if (settings.isConfigured()) {
                    try {
                        val api = PayVerifyApi.create(settings.serverUrl)
                        val res = api.heartbeat(settings.deviceKey, settings.deviceId)
                        if (res.isSuccessful) {
                            val hb = res.body()
                            settings.lastHeartbeatAt = System.currentTimeMillis()
                            settings.lastStatus = "Connected"
                            hb?.project?.name?.let { settings.projectName = it }
                            val phone = hb?.merchant?.telebirr_phone
                            val name = hb?.merchant?.telebirr_name
                            if (!phone.isNullOrBlank() || !name.isNullOrBlank()) {
                                settings.receiverLabel = listOfNotNull(phone, name).joinToString(" · ")
                            }
                        } else {
                            settings.lastStatus = "Heartbeat HTTP ${res.code()}"
                        }
                    } catch (e: Exception) {
                        settings.lastStatus = "Offline: ${e.message ?: "network error"}"
                    }

                    val pending = AppDatabase.getInstance(this@ForwarderService)
                        .smsDao()
                        .pendingCount()
                    if (pending > 0) {
                        SmsUploadWorker.enqueue(this@ForwarderService)
                    }
                }
                delay(5 * 60 * 1000L)
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        return START_STICKY
    }

    override fun onDestroy() {
        serviceScope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "SMS Forwarder Service",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Keeps PayVerify SMS forwarding active in the background"
            }
            getSystemService(NotificationManager::class.java)?.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(text: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("PayVerify Forwarder Active")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_dialog_email)
            .setOngoing(true)
            .setContentIntent(openIntent)
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "payverify_forwarder"
        private const val NOTIFICATION_ID = 1001

        fun start(context: Context) {
            val intent = Intent(context, ForwarderService::class.java)
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, ForwarderService::class.java))
        }
    }
}
