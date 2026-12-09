import { useRef, useState, type ChangeEvent } from 'react'
import { Button, Text } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { IconUpload } from '@tabler/icons-react'
import { useBlossomUpload } from '@/hooks/useBlossom'
import type { Signer } from '@/lib/identity'

interface UploadButtonProps {
  serverUrl: string
  /** Signs the BUD-11 auth event — relaykit's bridge when embedded, local login otherwise. */
  signer: Signer | null
  /** Own-tab mode only: opens the login dialog when not logged in. */
  onNeedLogin: () => void
  /** Embedded mode: why relaykit can't sign right now (shown instead of offering a login). */
  needLoginMessage?: string
  /** While it is still being worked out who can sign. */
  disabled?: boolean
}

/** BUD-02 upload straight to the server (works in both modes; needs a signer). */
export const UploadButton = ({ serverUrl, signer, onNeedLogin, needLoginMessage, disabled = false }: UploadButtonProps) => {
  const upload = useBlossomUpload(serverUrl, signer)
  const inputRef = useRef<HTMLInputElement>(null)
  const [remaining, setRemaining] = useState(0)

  const pickFiles = () => {
    if (!signer) {
      if (needLoginMessage) notifications.show({ title: 'cannot upload', message: needLoginMessage, color: 'red' })
      else onNeedLogin()
      return
    }
    inputRef.current?.click()
  }

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return
    const list = Array.from(files)
    setRemaining(list.length)
    const uploadNext = async (index: number) => {
      if (index >= list.length) return
      try {
        await upload.mutateAsync(list[index])
        notifications.show({ title: 'uploaded', message: <Text size="sm" truncate style={{ maxWidth: 200 }}>{list[index].name}</Text> })
      } catch (error) {
        notifications.show({
          title: `upload failed: ${list[index].name}`,
          message: error instanceof Error ? error.message : String(error),
          color: 'red',
        })
      }
      setRemaining(list.length - index - 1)
      await uploadNext(index + 1)
    }
    void uploadNext(0)
  }

  const onFilesChosen = (event: ChangeEvent<HTMLInputElement>) => {
    handleFiles(event.currentTarget.files)
    event.currentTarget.value = '' // allow re-picking the same file
  }

  return (
    <>
      <input ref={inputRef} type="file" multiple style={{ display: 'none' }} onChange={onFilesChosen} />
      <Button
        size="xs"
        variant="light"
        leftSection={<IconUpload size={14} />}
        onClick={pickFiles}
        loading={upload.isPending || remaining > 0}
        disabled={disabled}
      >
        {remaining > 0 ? `${remaining} left…` : 'upload'}
      </Button>
    </>
  )
}
