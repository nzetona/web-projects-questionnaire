"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { INBOX_STAGES, type InboxRow, type InboxStage } from "./inbox-model";

export function ProjectControls({
  row,
  owners,
  stageLabel,
}: {
  row: InboxRow;
  owners: { id: string; name: string }[];
  stageLabel: (stage: InboxStage) => string;
}) {
  const t = useTranslations("staff");
  const router = useRouter();
  const [stage, setStage] = useState<InboxStage>(row.stage);
  const [ownerId, setOwnerId] = useState(row.ownerId ?? "unassigned");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);

  async function saveProject() {
    setPending(true);
    setMessage("");
    setIsError(false);
    try {
      const response = await fetch(`/api/staff/submissions/${row.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          stage,
          ownerId: ownerId === "unassigned" ? null : ownerId,
        }),
      });
      if (!response.ok) {
        setIsError(true);
        setMessage(t("saveFailed"));
        return;
      }
      setMessage(t("saved"));
      router.refresh();
    } catch {
      setIsError(true);
      setMessage(t("networkError"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1.5 text-sm">
          <span className="text-muted-foreground">{t("stage")}</span>
          <Select value={stage} onValueChange={(value) => setStage(value as InboxStage)}>
            <SelectTrigger aria-label={t("stage")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {INBOX_STAGES.map((item) => (
                <SelectItem key={item} value={item}>
                  {stageLabel(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <label className="grid gap-1.5 text-sm">
          <span className="text-muted-foreground">{t("owner")}</span>
          <Select value={ownerId} onValueChange={setOwnerId}>
            <SelectTrigger aria-label={t("owner")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="unassigned">{t("unassigned")}</SelectItem>
              {owners.map((owner) => (
                <SelectItem key={owner.id} value={owner.id}>
                  {owner.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      </div>
      <div className="flex items-center justify-end gap-3">
        {message ? (
          <p className={isError ? "text-sm text-destructive" : "text-sm text-muted-foreground"} role={isError ? "alert" : "status"}>
            {message}
          </p>
        ) : null}
        <Button type="button" size="sm" disabled={pending} onClick={saveProject}>
          {t("save")}
        </Button>
      </div>
    </div>
  );
}
