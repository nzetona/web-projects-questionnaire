import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const loaderContainerVariants = cva("text-foreground", {
  variants: {
    variant: {
      inline: "inline-flex items-center gap-2.5",
      section:
        "flex min-h-[45vh] w-full flex-col items-center justify-center gap-3 px-4 py-12",
      fullscreen:
        "flex min-h-dvh w-full flex-col items-center justify-center gap-3 bg-background px-4 py-16 text-foreground",
    },
  },
  defaultVariants: {
    variant: "inline",
  },
})

const loaderSpinnerVariants = cva("ui-loader shrink-0", {
  variants: {
    size: {
      sm: "[--loader-size:1.25rem] [--loader-thickness:2px]",
      default: "[--loader-size:2rem] [--loader-thickness:2.5px]",
      lg: "[--loader-size:2.5rem] [--loader-thickness:3px]",
    },
  },
  defaultVariants: {
    size: "default",
  },
})

export interface LoaderProps
  extends React.ComponentProps<"div">,
    VariantProps<typeof loaderContainerVariants>,
    VariantProps<typeof loaderSpinnerVariants> {
  label?: string
  showLabel?: boolean
}

function Loader({
  className,
  variant = "inline",
  size = "default",
  label,
  showLabel = Boolean(label),
  ...props
}: LoaderProps) {
  const labelId = React.useId()
  const showVisibleLabel = Boolean(showLabel && label)
  const fallbackLabel = props["aria-label"] ?? label ?? "Loading"

  return (
    <div
      data-slot="loader"
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={cn(loaderContainerVariants({ variant }), className)}
      {...props}
    >
      <progress
        aria-labelledby={showVisibleLabel ? labelId : undefined}
        aria-label={showVisibleLabel ? undefined : fallbackLabel}
        className={cn(loaderSpinnerVariants({ size }))}
      />
      {showVisibleLabel ? (
        <span id={labelId} className="text-sm text-muted-foreground">
          {label}
        </span>
      ) : null}
    </div>
  )
}

export { Loader, loaderContainerVariants, loaderSpinnerVariants }

