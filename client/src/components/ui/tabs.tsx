import * as React from "react"
import * as TabsPrimitive from "@radix-ui/react-tabs"

import { cn } from "@/lib/utils"
import { InAllowedTab, LimitedTabs } from "@/lib/limited-page"

// Page tabs (`page`) show only the ones the person has rights to; tabs inside them are not limited.
const Allowed = React.createContext<string[] | null>(null)

function Tabs({ page, ...props }: React.ComponentPropsWithoutRef<typeof TabsPrimitive.Root> & { page?: boolean }) {
  const limited = React.useContext(LimitedTabs)
  return <Allowed.Provider value={page ? limited : null}><TabsPrimitive.Root {...props} /></Allowed.Provider>
}

const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, ...props }, ref) => {
  const strip = React.useRef<HTMLDivElement>(null)
  React.useImperativeHandle(ref, () => strip.current!)
  // On narrow screens the strip scrolls; keep the open tab fully in view without moving the page.
  React.useEffect(() => {
    const el = strip.current
    if (!el) return
    const show = () => {
      const on = el.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
      if (!on || el.scrollWidth <= el.clientWidth) return
      const a = el.getBoundingClientRect(), b = on.getBoundingClientRect()
      if (b.left < a.left + 4) el.scrollLeft += b.left - a.left - 4
      else if (b.right > a.right - 4) el.scrollLeft += b.right - a.right + 4
    }
    show()
    const watch = new MutationObserver(show)
    watch.observe(el, { subtree: true, childList: true, attributeFilter: ["data-state"] })
    return () => watch.disconnect()
  }, [])
  return (
  <TabsPrimitive.List
    ref={strip}
    className={cn(
      "inline-flex h-10 max-w-full items-center justify-start overflow-x-auto rounded-md bg-muted p-1 text-muted-foreground [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
      className
    )}
    {...props}
  />
  )
})
TabsList.displayName = TabsPrimitive.List.displayName

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => {
  const allowed = React.useContext(Allowed)
  if (allowed && !allowed.includes(props.value)) return null
  return (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-xs px-3 py-1.5 text-sm font-medium ring-offset-background transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs",
      className
    )}
    {...props}
  />
  )
})
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => {
  const allowed = React.useContext(Allowed)
  const inside = React.useContext(InAllowedTab)
  if (allowed && !allowed.includes(props.value)) return null
  return (
  <InAllowedTab.Provider value={inside || !!allowed}>
  <TabsPrimitive.Content
    ref={ref}
    className={cn(
      "mt-2 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
      className
    )}
    {...props}
  />
  </InAllowedTab.Provider>
  )
})
TabsContent.displayName = TabsPrimitive.Content.displayName

export { Tabs, TabsList, TabsTrigger, TabsContent }
