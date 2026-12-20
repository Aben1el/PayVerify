package com.payverify.forwarder.network

import okhttp3.OkHttpClient
import retrofit2.Response
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import java.util.concurrent.TimeUnit

data class PairRequest(
    val pairing_code: String,
    val device_id: String,
    val device_name: String
)

data class PairResponse(
    val ok: Boolean = false,
    val device_key: String? = null,
    val device_id: String? = null,
    val hardware_id: String? = null,
    val project_id: String? = null,
    val project_name: String? = null,
    val environment: String? = null,
    val merchant_name: String? = null,
    val telebirr_name: String? = null,
    val telebirr_phone: String? = null,
    val error: String? = null
)

data class HeartbeatProject(
    val id: String? = null,
    val name: String? = null,
    val environment: String? = null,
    val status: String? = null
)

data class HeartbeatMerchant(
    val id: String? = null,
    val name: String? = null,
    val telebirr_name: String? = null,
    val telebirr_phone: String? = null
)

data class HeartbeatResponse(
    val ok: Boolean = false,
    val server_time: Long? = null,
    val project: HeartbeatProject? = null,
    val merchant: HeartbeatMerchant? = null
)

data class SmsPayload(
    val sender: String,
    val body: String,
    val timestamp: Long
)

data class SmsResponse(
    val stored: Boolean = false,
    val duplicate: Boolean = false,
    val parsed: Boolean = false,
    val provider: String? = null,
    val txn_id: String? = null,
    val amount: Double? = null
)

interface PayVerifyApi {
    @POST("api/v1/device/pair")
    suspend fun pair(
        @Body payload: PairRequest
    ): Response<PairResponse>

    @GET("api/v1/device/me")
    suspend fun me(
        @Header("x-device-key") deviceKey: String,
        @Header("x-device-id") deviceId: String
    ): Response<HeartbeatResponse>

    @POST("api/v1/device/heartbeat")
    suspend fun heartbeat(
        @Header("x-device-key") deviceKey: String,
        @Header("x-device-id") deviceId: String
    ): Response<HeartbeatResponse>

    @POST("api/v1/device/sms")
    suspend fun uploadSms(
        @Header("x-device-key") deviceKey: String,
        @Header("x-device-id") deviceId: String,
        @Body payload: SmsPayload
    ): Response<SmsResponse>

    companion object {
        private val client: OkHttpClient by lazy {
            OkHttpClient.Builder()
                .connectTimeout(15, TimeUnit.SECONDS)
                .readTimeout(20, TimeUnit.SECONDS)
                .writeTimeout(20, TimeUnit.SECONDS)
                .build()
        }

        fun create(baseUrl: String): PayVerifyApi {
            val normalized = if (baseUrl.endsWith("/")) baseUrl else "$baseUrl/"
            return Retrofit.Builder()
                .baseUrl(normalized)
                .client(client)
                .addConverterFactory(GsonConverterFactory.create())
                .build()
                .create(PayVerifyApi::class.java)
        }
    }
}
