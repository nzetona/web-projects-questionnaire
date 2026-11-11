"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type ConfirmRequest = {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm?: () => void;
};

export function useConfirmDialog() {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);

  function ask(next: ConfirmRequest) {
    setRequest(next);
  }

  const confirm = (
    <Dialog open={request !== null} onOpenChange={(open) => { if (!open) setRequest(null); }}>
      <DialogContent persistent overlayClassName="z-[80]" className="z-[90] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{request?.title}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{request?.message}</p>
        <DialogFooter>
          {request?.cancelLabel ? (
            <Button type="button" variant="outline" onClick={() => setRequest(null)}>{request.cancelLabel}</Button>
          ) : null}
          <Button
            type="button"
            variant={request?.destructive ? "destructive" : "default"}
            onClick={() => {
              const action = request?.onConfirm;
              setRequest(null);
              action?.();
            }}
          >
            {request?.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { ask, confirm };
}
