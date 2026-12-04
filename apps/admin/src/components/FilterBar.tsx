import { Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/** Radix Select can't hold an empty value, so "any" stands for "no filter". */
const ANY = '__any__';

export interface FilterOption {
  value: string;
  label: string;
}
export interface FilterDef {
  key: string;
  label: string;
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
}

/**
 * Search and dropdown filters above a list (admin/02). Values come from, and go to, useUrlState.
 * Search waits until typing pauses, so the URL (and later the API) isn't hit on every key.
 */
export function FilterBar(props: {
  search?: { value: string; onChange: (value: string) => void; placeholder?: string };
  filters?: FilterDef[];
  onClear?: () => void;
}) {
  const searchValue = props.search?.value ?? '';
  const onSearch = props.search?.onChange;
  const [text, setText] = useState(searchValue);
  // Follow the URL when it changes from outside (back button, "Clear"): adjusted while rendering,
  // as React recommends, rather than in an effect.
  const [seen, setSeen] = useState(searchValue);
  if (seen !== searchValue) {
    setSeen(searchValue);
    setText(searchValue);
  }
  useEffect(() => {
    if (!onSearch || text === searchValue) return;
    const timer = setTimeout(() => onSearch(text), 300);
    return () => clearTimeout(timer);
  }, [text, searchValue, onSearch]);

  const active = Boolean(searchValue) || (props.filters ?? []).some((f) => f.value);
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      {props.search && (
        <div className="relative sm:w-64">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            aria-label={props.search.placeholder ?? 'Search'}
            placeholder={props.search.placeholder ?? 'Search'}
            className="pl-8"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
      )}
      {props.filters?.map((f) => (
        <Select
          key={f.key}
          value={f.value || ANY}
          onValueChange={(v) => f.onChange(v === ANY ? '' : v)}
        >
          <SelectTrigger className="w-full sm:w-44" aria-label={f.label}>
            <SelectValue placeholder={f.label} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Any {f.label.toLowerCase()}</SelectItem>
            {f.options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ))}
      {props.onClear && active && (
        <Button variant="ghost" size="sm" onClick={props.onClear}>
          <X aria-hidden /> Clear filters
        </Button>
      )}
    </div>
  );
}
