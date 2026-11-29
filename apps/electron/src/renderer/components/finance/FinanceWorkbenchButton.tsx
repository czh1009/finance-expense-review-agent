import { useState } from 'react'
import { ClipboardCheck } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@craft-agent/ui'
import { TopBarButton } from '../ui/TopBarButton'
import { FinanceWorkbenchDialog } from './FinanceWorkbenchDialog'

interface FinanceWorkbenchButtonProps {
  workspaceId: string | null
}

export function FinanceWorkbenchButton({ workspaceId }: FinanceWorkbenchButtonProps) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <TopBarButton
            aria-label="Finance review"
            disabled={!workspaceId}
            onClick={() => setOpen(true)}
          >
            <ClipboardCheck className="h-4 w-4 text-foreground/50" strokeWidth={1.5} />
          </TopBarButton>
        </TooltipTrigger>
        <TooltipContent side="bottom">Finance review</TooltipContent>
      </Tooltip>
      {workspaceId && (
        <FinanceWorkbenchDialog
          workspaceId={workspaceId}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </>
  )
}
