"use client";

import { useState, type ComponentType } from "react";
import { useNotify } from "~/hooks/useNotify";
import { useNotificationStore } from "~/stores/notificationStore";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "~/components/ui/card";
import { Switch } from "~/components/ui/switch";
import { Label } from "~/components/ui/label";
import { ScrollArea } from "~/components/ui/scroll-area";
import type { ToastType, ToastPriority } from "~/stores/toastQueueStore";
import type { NotifyStoreOptions } from "~/lib/notifications/notify-store";
import type { NotificationCategory, UnifiedNotification } from "~/types/unified-notifications";
import {
  Shield,
  Dollar as DollarSign,
  Globe,
  Trophy,
  Flash as Zap,
  Sparks as Sparkles,
  WarningTriangle as AlertTriangle,
  ShieldAlert,
  Trophy as Award,
  Play,
  Bell,
  Flask as FlaskConical,
} from "iconoir-react";
import { ValueSelect } from "~/components/ui/value-select";

const CATEGORIES: { label: string; value: NotificationCategory }[] = [
  { label: "System", value: "system" },
  { label: "Economic", value: "economic" },
  { label: "Diplomatic", value: "diplomatic" },
  { label: "Social", value: "social" },
  { label: "Governance", value: "governance" },
  { label: "Policy", value: "policy" },
  { label: "Security", value: "security" },
  { label: "Achievement", value: "achievement" },
  { label: "Crisis", value: "crisis" },
  { label: "Intelligence", value: "intelligence" },
  { label: "Military", value: "military" },
];

const TYPES: { label: string; value: ToastType }[] = [
  { label: "Success", value: "success" },
  { label: "Info", value: "info" },
  { label: "Warning", value: "warning" },
  { label: "Error", value: "error" },
];

const PRIORITIES: { label: string; value: ToastPriority }[] = [
  { label: "Low", value: "low" },
  { label: "Medium", value: "medium" },
  { label: "High", value: "high" },
  { label: "Critical", value: "critical" },
];

/** First marker found in a result line sets its colour; anything else is blue. */
const RESULT_COLORS = [
  ["✅", "bg-green/10 text-green"],
  ["❌", "bg-red/10 text-red"],
  ["🧪", "bg-purple/10 text-purple"],
  ["🎉", "bg-purple/10 text-purple"],
  ["🔴", "bg-red/10 text-red"],
  ["🏆", "bg-yellow/10 text-yellow"],
  ["🛡️", "bg-yellow/10 text-yellow"],
] as const;

const resultColor = (result: string) =>
  RESULT_COLORS.find(([marker]) => result.includes(marker))?.[1] ?? "bg-blue/10 text-blue";

const CUSTOM_SWITCHES = [
  { key: "persistent", label: "Persistent", hint: "Requires manual closing" },
  { key: "silent", label: "Silent", hint: "Suppress toast, add to center only" },
  { key: "hasAction", label: "Action callback", hint: "Include clickable action" },
] as const;

interface Preset {
  label: string;
  icon: ComponentType<{ className?: string }>;
  notification: NotifyStoreOptions;
  result: string;
}

interface PipelineTest extends Omit<Preset, "notification"> {
  hint: string;
  iconColor: string;
  notification: Omit<UnifiedNotification, "id" | "timestamp" | "status" | "context">;
  failure?: string;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const buttonVariant = (priority?: string) =>
  priority === "critical" ? "destructive" : "secondary";

export function TestSuitePanel() {
  const notify = useNotify();
  const addNotification = useNotificationStore((state) => state.addNotification);

  const [testResults, setTestResults] = useState<string[]>([]);

  // Custom notification simulator
  const [draft, setDraft] = useState({
    title: "Test Alert",
    message: "This is a simulated notification from the admin panel.",
    type: "info" as ToastType,
    priority: "medium" as ToastPriority,
    category: "system" as NotificationCategory,
    persistent: false,
    silent: false,
    hasAction: false,
    duration: "5000",
  });
  const change = (changes: Partial<typeof draft>) => setDraft((prev) => ({ ...prev, ...changes }));

  const addResult = (msg: string) => setTestResults((prev) => [...prev, msg]);
  const clearResults = () => setTestResults([]);
  const action = (label: string, result: string) => ({ label, onClick: () => addResult(result) });

  const presets: Preset[] = [
    {
      label: "Crisis alert",
      icon: ShieldAlert,
      notification: {
        title: "Major Crisis Declared",
        message:
          "A severe diplomatic crisis has broken out in Sector 4. Immediate intervention required.",
        type: "error",
        priority: "critical",
        category: "crisis",
        persistent: true,
        actions: [action("Deploy peacekeepers", "✅ Peacekeepers deployed")],
      },
      result: "🔴 Crisis alert triggered",
    },
    {
      label: "Achievement",
      icon: Award,
      notification: {
        title: "Milestone Achieved!",
        message: "Your nation has entered the top 5% of global GDP per capita.",
        type: "success",
        priority: "high",
        category: "achievement",
        duration: 7000,
      },
      result: "🏆 Achievement notification fired",
    },
    {
      label: "Security intel",
      icon: AlertTriangle,
      notification: {
        title: "Intrusion Attempt Blocked",
        message:
          "Firewall detected and neutralized a brute force attack on your intelligence database.",
        type: "warning",
        priority: "high",
        category: "security",
        duration: 6000,
      },
      result: "🛡️ Security alert fired",
    },
    {
      label: "Trade pact",
      icon: Sparkles,
      notification: {
        title: "New Trade Pact Proposal",
        message:
          "Burgundie has sent a bilateral commerce treaty proposal offering +12% Tariff efficiency.",
        type: "info",
        priority: "medium",
        category: "economic",
        duration: 5000,
        actions: [action("Accept treaty", "✅ Treaty accepted")],
      },
      result: "🤝 Trade pact notification fired",
    },
  ];

  // Sent through the notification store, in this order when the full suite runs
  const pipelineTests: PipelineTest[] = [
    {
      label: "Intelligence",
      hint: "Critical alert",
      icon: Shield,
      iconColor: "text-red",
      notification: {
        source: "intelligence",
        title: "🚨 TEST: Critical Intelligence Alert",
        message: "High-priority security alert detected. Test from admin panel.",
        category: "security",
        type: "alert",
        priority: "critical",
        severity: "urgent",
        deliveryMethod: "dynamic-island",
        actions: [
          { id: "test", type: "primary", ...action("Investigate", "🔍 Investigate clicked") },
        ],
        triggers: [{ type: "data-change", source: "admin-panel", data: {}, confidence: 1.0 }],
        relevanceScore: 90,
      },
      result: "✅ Intelligence notification created",
    },
    {
      label: "Economic",
      hint: "GDP update",
      icon: DollarSign,
      iconColor: "text-green",
      notification: {
        source: "intelligence",
        title: "📈 TEST: Economic Alert",
        message: "GDP has increased by 15.2% this quarter.",
        category: "economic",
        type: "alert",
        priority: "high",
        severity: "important",
        deliveryMethod: "dynamic-island",
        actions: [
          { id: "view", type: "primary", ...action("View dashboard", "📊 Dashboard opened") },
        ],
        triggers: [{ type: "data-change", source: "economic-system", data: {}, confidence: 0.9 }],
        relevanceScore: 85,
      },
      result: "✅ Economic notification created",
    },
    {
      label: "Diplomatic",
      hint: "Treaty event",
      icon: Globe,
      iconColor: "text-blue",
      notification: {
        source: "intelligence",
        title: "🕊️ TEST: Diplomatic Event",
        message: "Peace treaty signed between test countries.",
        category: "diplomatic",
        type: "update",
        priority: "medium",
        severity: "info",
        deliveryMethod: "toast",
        triggers: [{ type: "event", source: "diplomatic-system", data: {}, confidence: 0.95 }],
        relevanceScore: 80,
      },
      result: "✅ Diplomatic notification processed",
      failure: "❌ Diplomatic failed",
    },
    {
      label: "Achievement",
      hint: "Unlock test",
      icon: Trophy,
      iconColor: "text-yellow",
      notification: {
        source: "system",
        title: "🏆 TEST: Achievement Unlocked",
        message: "Admin Test Achievement: Successfully tested from admin panel.",
        category: "achievement",
        type: "success",
        priority: "high",
        severity: "important",
        deliveryMethod: "toast",
        triggers: [{ type: "achievement-unlocked", source: "system", data: {}, confidence: 1.0 }],
        relevanceScore: 90,
      },
      result: "✅ Achievement notification created",
    },
  ];

  const triggerPreset = ({ notification, result }: Preset) => {
    notify.notify(notification);
    addResult(result);
  };

  const handleCustomTrigger = () => {
    const { hasAction, ...fields } = draft;
    notify.notify({
      ...fields,
      message: draft.message || undefined,
      duration: draft.duration ? parseInt(draft.duration, 10) : undefined,
      actions: hasAction ? [action("Run test callback", "✅ Custom callback executed")] : undefined,
    });
    addResult(`📨 Custom "${draft.title}" notification triggered`);
  };

  const runTest = async ({ notification, result, failure = "❌ Failed" }: PipelineTest) => {
    try {
      await addNotification({
        ...notification,
        actionable: !!notification.actions,
        status: "pending",
        context: {} as UnifiedNotification["context"],
      });
      addResult(result);
    } catch (e) {
      addResult(`${failure}: ${e}`);
    }
  };

  const runFullTest = async () => {
    setTestResults(["🧪 Starting full system test..."]);
    for (const [i, test] of pipelineTests.entries()) {
      await wait(i === 0 ? 500 : 800);
      await runTest(test);
    }
    await wait(500);
    addResult("🎉 Full system test completed!");
  };

  return (
    <div className="space-y-6">
      <Card className="flex flex-col gap-6 py-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Zap className="text-yellow h-5 w-5" />
            Quick test presets
          </CardTitle>
          <CardDescription>Trigger pre-configured notification scenarios</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {presets.map((preset) => (
              <Button
                key={preset.label}
                variant={buttonVariant(preset.notification.priority)}
                onClick={() => triggerPreset(preset)}
              >
                <preset.icon className="mr-2 h-4 w-4" />
                {preset.label}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card className="flex flex-col gap-6 py-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FlaskConical className="text-purple h-5 w-5" />
            System integration tests
          </CardTitle>
          <CardDescription>
            Test full notification pipeline: store, services, and delivery handlers
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {pipelineTests.map((test) => (
              <Button
                key={test.label}
                variant={buttonVariant(test.notification.priority)}
                onClick={() => runTest(test)}
                className="h-auto"
              >
                <test.icon className={`${test.iconColor} mr-2 h-5 w-5`} />
                <div className="text-left">
                  <div className="text-body font-medium">{test.label}</div>
                  <div className="text-footnote opacity-70">{test.hint}</div>
                </div>
              </Button>
            ))}
          </div>

          <div className="flex gap-3">
            <Button onClick={runFullTest} className="flex-1">
              <Play className="mr-2 h-4 w-4" />
              Run full test suite
            </Button>
            <Button onClick={clearResults} variant="outline">
              Clear results
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="flex flex-col gap-6 py-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bell className="text-indigo h-5 w-5" />
            Custom notification simulator
          </CardTitle>
          <CardDescription>
            Configure and trigger a custom notification with specific parameters
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>Title</Label>
                <Input value={draft.title} onChange={(e) => change({ title: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label>Message</Label>
                <Textarea
                  value={draft.message}
                  onChange={(e) => change({ message: e.target.value })}
                  className="h-20"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label className="text-footnote">Type</Label>
                  <ValueSelect
                    value={draft.type}
                    onValueChange={(type) => change({ type })}
                    options={TYPES.map((t) => [t.value, t.label] as const)}
                    size="sm"
                    className="w-full"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-footnote">Priority</Label>
                  <ValueSelect
                    value={draft.priority}
                    onValueChange={(priority) => change({ priority })}
                    options={PRIORITIES.map((p) => [p.value, p.label] as const)}
                    size="sm"
                    className="w-full"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label className="text-footnote">Category</Label>
                <ValueSelect
                  value={draft.category}
                  onValueChange={(category) => change({ category })}
                  options={CATEGORIES.map((c) => [c.value, c.label] as const)}
                  size="sm"
                  className="w-full"
                />
              </div>
            </div>

            <div className="border-separator bg-surface rounded-control space-y-4 border p-4">
              {CUSTOM_SWITCHES.map(({ key, label, hint }) => (
                <div key={key} className="flex items-center justify-between">
                  <div>
                    <Label className="text-body font-medium">{label}</Label>
                    <p className="text-label-secondary text-footnote">{hint}</p>
                  </div>
                  <Switch
                    checked={draft[key]}
                    onCheckedChange={(checked) => change({ [key]: checked })}
                  />
                </div>
              ))}
              <div className="space-y-2">
                <Label htmlFor="notif-duration" className="text-footnote">
                  Auto-dismiss duration (ms)
                </Label>
                <Input
                  id="notif-duration"
                  type="number"
                  value={draft.duration}
                  onChange={(e) => change({ duration: e.target.value })}
                  disabled={draft.persistent}
                />
              </div>
              <Button onClick={handleCustomTrigger} className="w-full" size="lg">
                <Play className="mr-2 h-4 w-4" />
                Trigger custom notification
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="flex flex-col gap-6 py-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FlaskConical className="h-5 w-5" />
            Test results
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-48">
            {testResults.length === 0 ? (
              <p className="text-label-secondary text-body py-4 text-center">
                No test results yet. Run some tests above.
              </p>
            ) : (
              <div className="space-y-2">
                {testResults.map((result, i) => (
                  <div
                    key={i}
                    className={`rounded-control-sm text-footnote px-3 py-2 tabular-nums ${resultColor(result)}`}
                  >
                    {result}
                  </div>
                ))}
              </div>
            )}
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  );
}
