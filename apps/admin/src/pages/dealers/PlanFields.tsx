import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { DealerPlan } from '@/lib/dealers';

/** The plan as the team sets it up by hand (admin/18). */
export function PlanFields(props: { value: DealerPlan; onChange: (v: DealerPlan) => void }) {
  const v = props.value;
  const set = (patch: Partial<DealerPlan>) => props.onChange({ ...v, ...patch });
  const num = (s: string) => (s === '' ? 0 : Math.max(0, Math.floor(Number(s)) || 0));
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="grid gap-1 sm:col-span-2">
        <Label htmlFor="dealer-business">Business name</Label>
        <Input
          id="dealer-business"
          value={v.businessName}
          onChange={(e) => set({ businessName: e.target.value })}
        />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="dealer-plan">Plan name</Label>
        <Input
          id="dealer-plan"
          value={v.planName}
          onChange={(e) => set({ planName: e.target.value })}
        />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="dealer-credits">Reports a month</Label>
        <Input
          id="dealer-credits"
          inputMode="numeric"
          value={String(v.monthlyCredits)}
          onChange={(e) => set({ monthlyCredits: num(e.target.value) })}
        />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="dealer-price">Price a month (Rs)</Label>
        <Input
          id="dealer-price"
          inputMode="numeric"
          value={String(v.pricePkr)}
          onChange={(e) => set({ pricePkr: num(e.target.value) })}
        />
      </div>
      <label className="flex items-center gap-2 self-end text-sm">
        <input
          type="checkbox"
          className="size-4"
          checked={v.verifiedBadge}
          onChange={(e) => set({ verifiedBadge: e.target.checked })}
        />
        “Verified history” badge
      </label>
    </div>
  );
}
