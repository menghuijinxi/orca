package expo.modules.orcagziputf8codec

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.sharedobjects.SharedObject
import java.security.MessageDigest

class DownloadSha256 : SharedObject() {
  val digest = MessageDigest.getInstance("SHA-256")
}

// Sync avoids a thread hop when reading Uint8Array; each window takes only a few ms.
class OrcaGzipUtf8CodecModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("OrcaGzipUtf8Codec")

    Function("gunzip") { input: ByteArray, outputLimit: Int ->
      gunzipBounded(input, outputLimit)
    }

    Function("decodeUtf8") { input: ByteArray ->
      decodeStrictUtf8(input)
    }

    Function("sha256") { input: ByteArray ->
      MessageDigest.getInstance("SHA-256").digest(input)
    }

    Class("DownloadSha256", DownloadSha256::class) {
      Constructor { DownloadSha256() }
      Function("update") { hash: DownloadSha256, input: ByteArray ->
        hash.digest.update(input)
      }
      Function("snapshot") { hash: DownloadSha256 ->
        (hash.digest.clone() as MessageDigest).digest()
      }
    }

    // Async: a whole bundle asset can take tens of ms, too long to hold the JS thread.
    AsyncFunction("brotliDecompress") { input: ByteArray, outputLimit: Int ->
      brotliDecompressBounded(input, outputLimit)
    }
  }
}
