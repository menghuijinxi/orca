import { defineFixture } from '../../component-fixtures/component-fixture'
import { FileDownloadList } from './FileDownloadCard'

const archive = { id: 1, name: 'win-unpacked.zip', receivedBytes: 112721920, totalBytes: 289947689 }

export const concurrent = defineFixture({
  width: 360,
  render: () => (
    <div className="p-3">
      <FileDownloadList
        downloads={[
          archive,
          { id: 2, name: 'Orca-P2P-android-arm64-v8a.apk', receivedBytes: 1572864 },
          { id: 3, name: 'remote-workspace-export-with-a-long-filename.zip', receivedBytes: 0 }
        ]}
      />
    </div>
  )
})

export const collapsed = defineFixture({
  width: 320,
  render: () => (
    <div className="p-3">
      <FileDownloadList downloads={[archive]} />
    </div>
  ),
  interact: (frame) => frame.querySelector('button')?.click()
})
