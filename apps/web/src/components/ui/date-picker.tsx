"use client";
import { Calendar, DateField, DatePicker as HeroDatePicker, Label } from "@heroui/react";
import { parseDate } from "@internationalized/date";
import { useState } from "react";
import { today } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "./button";

/** `value` and `onChange` use `YYYY-MM-DD`, or "" when no date is set, like a native date input. */
export function DatePicker({ label, value, onChange, labelClassName }: {
  label: string; value: string; onChange: (value: string) => void; labelClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
  };
  return (
    <HeroDatePicker className="w-full min-w-0 gap-2" value={value ? parseDate(value) : null}
      onChange={(d) => onChange(d?.toString() ?? "")} isOpen={open} onOpenChange={setOpen}>
      <Label className={cn("text-sm font-medium leading-none text-foreground", labelClassName)}>{label}</Label>
      <DateField.Group fullWidth>
        <DateField.Input>{(segment) => <DateField.Segment segment={segment} />}</DateField.Input>
        <DateField.Suffix>
          <HeroDatePicker.Trigger>
            <HeroDatePicker.TriggerIndicator />
          </HeroDatePicker.Trigger>
        </DateField.Suffix>
      </DateField.Group>
      <HeroDatePicker.Popover>
        <Calendar aria-label={label}>
          <Calendar.Header>
            <Calendar.YearPickerTrigger>
              <Calendar.YearPickerTriggerHeading />
              <Calendar.YearPickerTriggerIndicator />
            </Calendar.YearPickerTrigger>
            <Calendar.NavButton slot="previous" />
            <Calendar.NavButton slot="next" />
          </Calendar.Header>
          <Calendar.Grid>
            <Calendar.GridHeader>{(day) => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}</Calendar.GridHeader>
            <Calendar.GridBody>{(date) => <Calendar.Cell date={date} />}</Calendar.GridBody>
          </Calendar.Grid>
          <Calendar.YearPickerGrid>
            <Calendar.YearPickerGridBody>{({ year }) => <Calendar.YearPickerCell year={year} />}</Calendar.YearPickerGridBody>
          </Calendar.YearPickerGrid>
        </Calendar>
        <div className="flex justify-between">
          <Button type="button" variant="link" size="sm" onClick={() => pick("")}>Clear</Button>
          <Button type="button" variant="link" size="sm" onClick={() => pick(today())}>Today</Button>
        </div>
      </HeroDatePicker.Popover>
    </HeroDatePicker>
  );
}
