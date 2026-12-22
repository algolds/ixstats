"use client";

import { useState } from "react";
import { api } from "~/trpc/react";
import { ALL_REALMS } from "~/lib/realms/realm-ids";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Card, CardContent } from "~/components/ui/card";
import { Badge } from "~/components/ui/badge";
import { Switch } from "~/components/ui/switch";
import { Label } from "~/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "~/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { useNotify } from "~/hooks/useNotify";
import {
  ControlSlider as SlidersHorizontal,
  Plus,
  Trash as Trash2,
  Undo as RotateCcw,
} from "iconoir-react";

interface ThresholdForm {
  id: string | undefined;
  countryId: string;
  userId: string;
  alertType: string;
  metricName: string;
  criticalMin: string;
  criticalMax: string;
  highMin: string;
  highMax: string;
  mediumMin: string;
  mediumMax: string;
  notifyOnCritical: boolean;
  notifyOnHigh: boolean;
  notifyOnMedium: boolean;
  isActive: boolean;
}

const emptyForm: ThresholdForm = {
  id: undefined,
  countryId: "",
  userId: "system",
  alertType: "numeric",
  metricName: "",
  criticalMin: "",
  criticalMax: "",
  highMin: "",
  highMax: "",
  mediumMin: "",
  mediumMax: "",
  notifyOnCritical: true,
  notifyOnHigh: true,
  notifyOnMedium: false,
  isActive: true,
};

/** One threshold row per severity. */
const LEVELS = [
  {
    label: "Critical",
    color: "text-red",
    min: "criticalMin",
    max: "criticalMax",
    notify: "notifyOnCritical",
  },
  { label: "High", color: "text-orange", min: "highMin", max: "highMax", notify: "notifyOnHigh" },
  {
    label: "Medium",
    color: "text-yellow",
    min: "mediumMin",
    max: "mediumMax",
    notify: "notifyOnMedium",
  },
] as const;

/** A blank bound is left out of the saved rule. */
const parseBound = (text: string) => (text ? parseFloat(text) : undefined);

export function AlertRulesPanel() {
  const notify = useNotify();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState<ThresholdForm>(emptyForm);

  const { data, isLoading, refetch } = api.notifications.getAlertThresholds.useQuery();
  const { data: countries } = api.countries.getSelectList.useQuery({
    limit: 250,
    realm: ALL_REALMS,
  });

  const updateMutation = api.notifications.updateAlertThreshold.useMutation({
    onSuccess: () => {
      notify.success("Threshold saved");
      setDialogOpen(false);
      setForm(emptyForm);
      refetch();
    },
    onError: (e) => notify.error("Save failed", e.message),
  });

  const deleteMutation = api.notifications.deleteAlertThreshold.useMutation({
    onSuccess: () => {
      notify.success("Threshold deleted");
      refetch();
    },
    onError: (e) => notify.error("Delete failed", e.message),
  });

  const handleEdit = (threshold: NonNullable<typeof data>["thresholds"][number]) => {
    setForm({
      id: threshold.id,
      countryId: threshold.countryId,
      userId: threshold.userId,
      alertType: threshold.alertType,
      metricName: threshold.metricName,
      criticalMin: threshold.criticalMin?.toString() ?? "",
      criticalMax: threshold.criticalMax?.toString() ?? "",
      highMin: threshold.highMin?.toString() ?? "",
      highMax: threshold.highMax?.toString() ?? "",
      mediumMin: threshold.mediumMin?.toString() ?? "",
      mediumMax: threshold.mediumMax?.toString() ?? "",
      notifyOnCritical: threshold.notifyOnCritical,
      notifyOnHigh: threshold.notifyOnHigh,
      notifyOnMedium: threshold.notifyOnMedium,
      isActive: threshold.isActive,
    });
    setDialogOpen(true);
  };

  const handleSave = () => {
    if (!form.metricName.trim()) {
      notify.error("Metric name required");
      return;
    }

    updateMutation.mutate({
      ...form,
      criticalMin: parseBound(form.criticalMin),
      criticalMax: parseBound(form.criticalMax),
      highMin: parseBound(form.highMin),
      highMax: parseBound(form.highMax),
      mediumMin: parseBound(form.mediumMin),
      mediumMax: parseBound(form.mediumMax),
    });
  };

  const field = (key: keyof ThresholdForm) => ({
    value: form[key] as string,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((prev) => ({ ...prev, [key]: e.target.value })),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Button
            onClick={() => {
              setForm(emptyForm);
              setDialogOpen(true);
            }}
            size="sm"
          >
            <Plus className="mr-2 h-4 w-4" />
            New threshold
          </Button>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            <RotateCcw className="mr-2 h-4 w-4" />
            Refresh
          </Button>
        </div>
        <Badge variant="outline">
          {data?.thresholds.length ?? 0} rule{(data?.thresholds.length ?? 0) !== 1 ? "s" : ""}
        </Badge>
      </div>

      <Card className="flex flex-col gap-6 py-6">
        <CardContent className="p-0">
          <Table containerClassName="max-h-[600px]">
            <TableHeader sticky>
              <TableRow>
                <TableHead>Metric</TableHead>
                <TableHead>Alert type</TableHead>
                <TableHead>Country</TableHead>
                {LEVELS.map((level) => (
                  <TableHead key={level.label} className="text-center">
                    {level.label}
                  </TableHead>
                ))}
                <TableHead className="text-center">Active</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-label-secondary py-8 text-center">
                    Loading...
                  </TableCell>
                </TableRow>
              ) : data?.thresholds.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-label-secondary py-8 text-center">
                    <SlidersHorizontal className="mx-auto mb-2 h-8 w-8 opacity-50" />
                    No alert rules configured
                  </TableCell>
                </TableRow>
              ) : (
                data?.thresholds.map((t) => {
                  const country = countries?.find((c: any) => c.id === t.countryId);
                  return (
                    <TableRow
                      key={t.id}
                      className={!t.isActive ? "opacity-50" : "cursor-pointer"}
                      onClick={() => handleEdit(t)}
                    >
                      <TableCell className="font-medium">{t.metricName}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{t.alertType}</Badge>
                      </TableCell>
                      <TableCell className="text-body">
                        {country?.name ?? t.countryId.slice(0, 8)}
                      </TableCell>
                      {LEVELS.map((level) => (
                        <TableCell key={level.label} className="text-center">
                          {t[level.min] ?? "—"} / {t[level.max] ?? "—"}
                        </TableCell>
                      ))}
                      <TableCell className="text-center">
                        <div
                          className={`mx-auto h-2 w-2 rounded-full ${t.isActive ? "bg-green" : "bg-fill"}`}
                        />
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="w-8 p-0"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (confirm("Delete this threshold rule?")) {
                              deleteMutation.mutate({ id: t.id });
                            }
                          }}
                          disabled={deleteMutation.isPending}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{form.id ? "Edit Threshold" : "New Threshold"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Metric Name *</Label>
                <Input placeholder="e.g. GDP Growth Rate" {...field("metricName")} />
              </div>
              <div className="space-y-2">
                <Label>Alert type</Label>
                <Input placeholder="numeric" {...field("alertType")} />
              </div>
            </div>

            <div className="space-y-2">
              <Label>Country ID</Label>
              <Input placeholder="Country ID" {...field("countryId")} />
            </div>

            {LEVELS.map((level) => (
              <div key={level.label} className="grid grid-cols-3 gap-3">
                <div className="space-y-2">
                  <Label className={level.color}>{level.label} min</Label>
                  <Input type="number" placeholder="Min" {...field(level.min)} />
                </div>
                <div className="space-y-2">
                  <Label className={level.color}>{level.label} max</Label>
                  <Input type="number" placeholder="Max" {...field(level.max)} />
                </div>
                <div className="space-y-2">
                  <Label>Notify</Label>
                  <div className="pt-2">
                    <Switch
                      checked={form[level.notify]}
                      onCheckedChange={(v) => setForm((p) => ({ ...p, [level.notify]: v }))}
                    />
                  </div>
                </div>
              </div>
            ))}

            <div className="flex items-center gap-2">
              <Switch
                checked={form.isActive}
                onCheckedChange={(v) => setForm((p) => ({ ...p, isActive: v }))}
              />
              <Label>Active</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={updateMutation.isPending}>
              {updateMutation.isPending ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
