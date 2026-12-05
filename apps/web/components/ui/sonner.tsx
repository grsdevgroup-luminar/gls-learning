"use client"

import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CheckIcon, InfoIcon, TriangleAlertIcon, XIcon, Loader2Icon } from "lucide-react"

// Visual style ("Aurora") lives in globals.css under `.aurora-toast`.
const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      closeButton
      icons={{
        success: <CheckIcon className="size-4" strokeWidth={2.6} />,
        info: <InfoIcon className="size-4" strokeWidth={2.6} />,
        warning: <TriangleAlertIcon className="size-4" strokeWidth={2.6} />,
        error: <XIcon className="size-4" strokeWidth={2.6} />,
        loading: <Loader2Icon className="size-4 animate-spin" strokeWidth={2.6} />,
      }}
      style={{ "--width": "370px" } as React.CSSProperties}
      toastOptions={{ classNames: { toast: "aurora-toast" } }}
      {...props}
    />
  )
}

export { Toaster }
