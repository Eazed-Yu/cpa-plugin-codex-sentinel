import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { AccountDrawer } from "@/components/dialogs/AccountDrawer"
import { ConfirmDialog } from "@/components/dialogs/ConfirmDialog"
import { ConnectionDialog } from "@/components/dialogs/ConnectionDialog"
import { DetailDialog } from "@/components/dialogs/DetailDialog"
import { PlanEditorDialog } from "@/components/dialogs/PlanEditorDialog"
import { TopBar } from "@/components/sentinel/TopBar"
import { SentinelProvider, useSentinel } from "@/context/sentinel-context"
import { HistoryPage } from "@/features/HistoryPage"
import { LoginView } from "@/features/LoginView"
import { ManualPage } from "@/features/ManualPage"
import { OverviewPage } from "@/features/OverviewPage"
import { SchedulePage } from "@/features/SchedulePage"
import { SettingsPage } from "@/features/SettingsPage"

function ConsoleShell() {
  const { connected, tab, resolvedTheme } = useSentinel()

  const renderView = () => {
    if (!connected) return <LoginView />
    switch (tab) {
      case "overview":
        return <OverviewPage />
      case "schedule":
        return <SchedulePage />
      case "history":
        return <HistoryPage />
      case "settings":
        return <SettingsPage />
      case "manual":
      default:
        return <ManualPage />
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <TopBar />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-[1360px] flex-1 px-3.5 pt-5 pb-14 outline-none sm:px-6"
      >
        {renderView()}
      </main>

      <ConfirmDialog />
      <ConnectionDialog />
      <AccountDrawer />
      <PlanEditorDialog />
      <DetailDialog />

      <Toaster
        theme={resolvedTheme === "dark" ? "dark" : "light"}
        position="bottom-right"
        closeButton
      />
    </div>
  )
}

export function App() {
  return (
    <TooltipProvider delayDuration={180}>
      <SentinelProvider>
        <ConsoleShell />
      </SentinelProvider>
    </TooltipProvider>
  )
}

export default App
