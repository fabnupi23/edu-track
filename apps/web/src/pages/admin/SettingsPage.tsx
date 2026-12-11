import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useApi } from "../../api/context";
import { keys, useSettings } from "../../api/queries";
import type { Settings } from "../../api/types";
import { Card, ErrorMessage, Field, Notice, PageHeader, Spinner } from "../../components/ui";

export function SettingsPage() {
  const settings = useSettings();
  return (
    <>
      <PageHeader title="Settings" subtitle="Institution-wide grading scale." />
      {settings.isPending ? <Spinner /> : null}
      {settings.isError ? <ErrorMessage error={settings.error} /> : null}
      {settings.data ? <SettingsForm settings={settings.data} /> : null}
    </>
  );
}

function SettingsForm({ settings }: { settings: Settings }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    institutionName: settings.institutionName,
    scaleMax: String(settings.scaleMax),
    passingPercent: String(settings.passingPercent),
  });
  const save = useMutation({
    mutationFn: () =>
      api.put<Settings>("/settings", {
        institutionName: form.institutionName,
        scaleMax: Number(form.scaleMax),
        passingPercent: Number(form.passingPercent),
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(keys.settings, data);
      // Pass/fail and scale values are computed with these settings everywhere.
      void queryClient.invalidateQueries();
    },
  });
  const set = (field: keyof typeof form) => (e: { target: { value: string } }) => {
    save.reset();
    setForm((f) => ({ ...f, [field]: e.target.value }));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate();
  };
  return (
    <Card>
      <form className="form-grid" onSubmit={submit}>
        <Field label="Institution name">
          {(p) => (
            <input
              {...p}
              required
              maxLength={120}
              value={form.institutionName}
              onChange={set("institutionName")}
            />
          )}
        </Field>
        <Field
          label="Top of the grading scale"
          hint="Grades are reported from 0 to this value, e.g. 5.0 or 10."
        >
          {(p) => (
            <input
              {...p}
              type="number"
              required
              min={1}
              max={100}
              step={0.1}
              value={form.scaleMax}
              onChange={set("scaleMax")}
            />
          )}
        </Field>
        <Field label="Passing percentage" hint="A course grade at or above this percentage passes.">
          {(p) => (
            <input
              {...p}
              type="number"
              required
              min={0}
              max={100}
              step={0.01}
              value={form.passingPercent}
              onChange={set("passingPercent")}
            />
          )}
        </Field>
        <p className="muted small">
          Changing the scale affects open terms immediately. Closed terms keep the final grades
          recorded when they closed.
        </p>
        {save.isError ? <ErrorMessage error={save.error} /> : null}
        {save.isSuccess ? <Notice tone="success">Settings saved.</Notice> : null}
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={save.isPending}>
            Save
          </button>
        </div>
      </form>
    </Card>
  );
}
