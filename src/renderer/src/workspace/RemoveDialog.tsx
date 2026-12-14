import { useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { CircleAlert } from 'lucide-react'

interface RemoveDialogProps {
  title: string
  description: string
  onCancel: () => void
  onConfirm: () => Promise<void>
}

export function RemoveDialog({ title, description, onCancel, onConfirm }: RemoveDialogProps) {
  const cancel = useRef<HTMLButtonElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    setBusy(true)
    setError('')
    try {
      await onConfirm()
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败，请重试。')
    } finally {
      setBusy(false)
    }
  }

  return <Dialog.Root open onOpenChange={open => !open && !busy && onCancel()}>
    <Dialog.Portal>
      <Dialog.Overlay className="vn-dialog-overlay">
        <Dialog.Content className="vn-dialog vn-remove-dialog" role="alertdialog" onOpenAutoFocus={e => {
          e.preventDefault()
          trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
          cancel.current?.focus()
        }} onCloseAutoFocus={e => {
          if (trigger.current?.isConnected) {
            e.preventDefault()
            trigger.current.focus()
          }
        }}>
          <div className="vn-dialog-head"><Dialog.Title>{title}</Dialog.Title></div>
          <div className="vn-dialog-body">
            <Dialog.Description>{description} 此操作无法撤销，不会删除导入的源文件或已导出的音频。</Dialog.Description>
            {error && <div className="vn-seg-error" role="alert"><CircleAlert size={14} />{error}</div>}
          </div>
          <div className="vn-dialog-foot">
            <button ref={cancel} type="button" className="vn-btn" disabled={busy} onClick={onCancel}>取消</button>
            <button type="button" className="vn-btn vn-btn-danger" disabled={busy} onClick={() => void submit()}>
              {busy ? '正在删除…' : '确认删除'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Overlay>
    </Dialog.Portal>
  </Dialog.Root>
}
