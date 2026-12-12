package org.auibar.aris.mobile.util

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class ConnectivityObserver @Inject constructor(
    @ApplicationContext private val context: Context,
) {
    /**
     * Online while at least one network has internet. A phone often has Wi-Fi and mobile data at once:
     * losing one of them, or a capability update of one, must not mark the phone offline.
     */
    val isOnline: Flow<Boolean> = callbackFlow {
        val connectivityManager = context.getSystemService(Context.CONNECTIVITY_SERVICE)
            as ConnectivityManager
        val withInternet = mutableSetOf<Network>()

        fun publish() {
            val online = synchronized(withInternet) { withInternet.isNotEmpty() }
            trySend(online)
        }

        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
                synchronized(withInternet) {
                    if (capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                        withInternet += network
                    } else {
                        withInternet -= network
                    }
                }
                publish()
            }

            override fun onLost(network: Network) {
                synchronized(withInternet) { withInternet -= network }
                publish()
            }
        }

        // Initial state, before the first callbacks arrive
        connectivityManager.activeNetwork?.let { active ->
            if (connectivityManager.getNetworkCapabilities(active)
                    ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
            ) {
                synchronized(withInternet) { withInternet += active }
            }
        }
        publish()

        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        connectivityManager.registerNetworkCallback(request, callback)

        awaitClose {
            connectivityManager.unregisterNetworkCallback(callback)
        }
    }.distinctUntilChanged()
}
