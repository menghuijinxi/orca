import { Alert, Platform, ToastAndroid } from 'react-native'
import type { File as FsFile } from 'expo-file-system'
import { createFileDownloadProgress } from '../../../../src/shared/file-content/file-download-progress'
import { saveOrcaDownload, shareFile } from '../../../modules/orca-mobile-web-shell/src/index'
import { fileShareParamsSchema } from '../../mobile-web-shell/bridge/native-capabilities/bridge-file-share-verb'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { createNativeHostFileHandoff } from '../host-file-handoff/native-host-file-handoff'

// Android's share intent needs a type; iOS reads it from the file's extension.
const UNKNOWN_FILE_MIME = 'application/octet-stream'

async function presentDownload(uri: string, file: FsFile, isFocused: () => boolean): Promise<void> {
  const mime = file.type || UNKNOWN_FILE_MIME
  if (Platform.OS !== 'android' || Platform.Version < 29) {
    return shareFile(uri, mime)
  }
  const action = await new Promise<'cancel' | 'share' | 'save'>((resolve) => {
    Alert.alert(
      '文件已就绪',
      `${file.name}\n${(file.size / 1048576).toFixed(2)} MiB`,
      [
        { text: '取消', style: 'cancel', onPress: () => resolve('cancel') },
        { text: '分享', onPress: () => resolve('share') },
        { text: '保存到下载目录', onPress: () => resolve('save') }
      ],
      { cancelable: true, onDismiss: () => resolve('cancel') }
    )
  })
  if (!isFocused() || action === 'cancel') {
    return
  }
  if (action === 'share') {
    return shareFile(uri, mime)
  }
  try {
    await saveOrcaDownload(file.uri, mime)
    ToastAndroid.show('已保存到 Download/Orca', ToastAndroid.LONG)
  } catch (error) {
    ToastAndroid.show('保存失败，请检查剩余存储空间后重试', ToastAndroid.LONG)
    throw error
  }
}

export function createNativeFileSharer(
  readClient: () => RpcClient | null,
  isFocused: () => boolean,
  hostId: string
) {
  const downloads = createFileDownloadProgress()
  const handoff = createNativeHostFileHandoff({
    folder: 'orca-file-share',
    noun: 'file',
    outdatedHostCode: 'native_file_host_outdated',
    allowEmpty: true,
    downloadHostId: hostId,
    downloads,
    readClient,
    isFocused,
    present: (uri, file) => presentDownload(uri, file, isFocused)
  })
  return {
    downloads,
    serve: async (params: unknown): Promise<Record<string, never>> => {
      const request = fileShareParamsSchema.parse(params)
      if (request.action === 'open') {
        await handoff.open(request)
      } else {
        handoff.cancel()
      }
      return {}
    },
    dispose: handoff.cancel
  }
}
