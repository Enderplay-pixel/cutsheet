import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/useT'
import { uiT } from '@/lib/i18n'

/** Unsichtbarer Name des Schließen-Knopfs - Hooks gehen im forwardRef-Pfeil unten nicht ohne Umbau. */
function SchliessenText() {
  const tt = useT()
  return <>{tt(uiT.close)}</>
}

const Dialog = DialogPrimitive.Root
const DialogTrigger = DialogPrimitive.Trigger
const DialogPortal = DialogPrimitive.Portal
const DialogClose = DialogPrimitive.Close

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      'fixed inset-0 z-50 bg-black/40 backdrop-blur-md',
      'data-[state=open]:animate-in data-[state=closed]:animate-out',
      'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
      className
    )}
    {...props}
  />
))
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

/**
 * Merkt sich, was vor dem Öffnen den Fokus hatte (AP D5). Gelesen wird beim
 * ersten Rendern des Inhalts: Ein `autoFocus` im Dialog greift erst danach.
 * Kam der Klick aus einem Menü, zählt dessen Auslöser - der Eintrag selbst
 * ist weg, wenn der Dialog schließt.
 */
function FokusMerker({ ziel }: { ziel: React.MutableRefObject<HTMLElement | null> }) {
  React.useState(() => {
    const aktiv = document.activeElement as HTMLElement | null
    const menue = aktiv?.closest('[role=menu]')?.getAttribute('aria-labelledby')
    ziel.current = (menue && document.getElementById(menue)) || aktiv
    return null
  })
  return null
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>
>(({ className, children, onCloseAutoFocus, ...props }, ref) => {
  const vorher = React.useRef<HTMLElement | null>(null)
  return (
  <DialogPortal>
    <DialogOverlay />
    <DialogPrimitive.Content
      ref={ref}
      // Zurück auf den Auslöser (AP D5). Radix kennt nur `DialogTrigger`; die
      // meisten Dialoge hier öffnen über einen Zustand, und nach dem Schließen
      // stand der Fokus auf der Seite (gemessen am 29.11.2026).
      onCloseAutoFocus={(e) => {
        onCloseAutoFocus?.(e)
        if (e.defaultPrevented) return
        const ziel = vorher.current
        if (ziel && ziel !== document.body && ziel.isConnected) { e.preventDefault(); ziel.focus() }
      }}
      className={cn(
        'fixed left-[50%] top-[50%] z-50 grid w-[calc(100%-2rem)] max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4',
        'border border-border/60 bg-card p-6 shadow-2xl rounded-3xl',
        'data-[state=open]:animate-in data-[state=closed]:animate-out',
        'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
        'data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
        'data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%]',
        'data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]',
        className
      )}
      {...props}
    >
      <FokusMerker ziel={vorher} />
      {children}
      <DialogPrimitive.Close className={cn(
        'absolute right-4 top-4 rounded-lg p-1',
        'text-muted-foreground/60 hover:text-foreground hover:bg-foreground/6',
        'transition-[background-color,color] duration-150',
        'focus:outline-none focus:ring-2 focus:ring-ring',
        'disabled:pointer-events-none',
      )}>
        <X className="h-4 w-4" />
        <span className="sr-only"><SchliessenText /></span>
      </DialogPrimitive.Close>
    </DialogPrimitive.Content>
  </DialogPortal>
  )
})
DialogContent.displayName = DialogPrimitive.Content.displayName

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex flex-col space-y-1.5 text-center sm:text-left', className)} {...props} />
)
DialogHeader.displayName = 'DialogHeader'

const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:space-x-2', className)} {...props} />
)
DialogFooter.displayName = 'DialogFooter'

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title ref={ref} className={cn('text-base font-semibold leading-none tracking-tight', className)} {...props} />
))
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description ref={ref} className={cn('text-sm text-muted-foreground/80', className)} {...props} />
))
DialogDescription.displayName = DialogPrimitive.Description.displayName

export {
  Dialog, DialogPortal, DialogOverlay, DialogClose, DialogTrigger,
  DialogContent, DialogHeader, DialogFooter, DialogTitle, DialogDescription,
}
