import type { AccessFormViewModel } from "@/features/accounts/model/access-form/access-form.contract";

type ReaderFormProps = Readonly<{ form: AccessFormViewModel }>;

const ReaderForm = ({ form }: ReaderFormProps): React.JSX.Element => (
  <form action={form.action} method={form.method} className="space-y-6">
    {form.fields.map((field) => (
      <div className="space-y-2" key={field.id}>
        <label className="block font-medium text-slate-900" htmlFor={field.id}>{field.label}</label>
        <input
          autoComplete={field.autoComplete}
          className="block w-full rounded-md border border-slate-400 bg-white px-3 py-2 text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-800"
          id={field.id}
          inputMode={"inputMode" in field ? field.inputMode : undefined}
          maxLength={field.maxLength}
          minLength={"minLength" in field ? field.minLength : undefined}
          name={field.name}
          required={field.required}
          type={field.type}
          aria-describedby={"instruction" in field ? `${field.id}-instruction` : undefined}
        />
        {"instruction" in field && <p className="text-sm text-slate-600" id={`${field.id}-instruction`}>{field.instruction}</p>}
      </div>
    ))}
    <button className="rounded-md bg-blue-900 px-4 py-2 font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-900" type="submit">
      {form.submitLabel}
    </button>
  </form>
);

export default ReaderForm;
