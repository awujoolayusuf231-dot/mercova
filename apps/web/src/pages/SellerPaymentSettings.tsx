import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';

type SettingsRow = {
  owner_id: string;
  payment_instructions: string;
  payment_contact: string | null;
  preferred_methods: string[];
  is_enabled: boolean;
};
const methods = [
  { id: 'bank_transfer', label: 'Bank transfer', hint: 'Share your bank name, account name and number.' },
  { id: 'cash_on_delivery', label: 'Cash on delivery', hint: 'Collect payment when the order reaches the buyer.' },
  { id: 'cash_pickup', label: 'Cash on pickup', hint: 'Collect payment when the buyer picks up.' },
  { id: 'other', label: 'Other arrangement', hint: 'Explain the agreed payment arrangement in your instructions.' },
];

export default function SellerPaymentSettings({ ownerId }: { ownerId: string }) {
  const [instructions, setInstructions] = useState('');
  const [contact, setContact] = useState('');
  const [selectedMethods, setSelectedMethods] = useState<string[]>(['bank_transfer']);
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      const { data, error: loadError } = await supabase.from('seller_payment_settings')
        .select('owner_id,payment_instructions,payment_contact,preferred_methods,is_enabled')
        .eq('owner_id', ownerId).maybeSingle();
      if (!active) return;
      if (loadError) setError(loadError.message);
      else if (data) {
        const row = data as SettingsRow;
        setInstructions(row.payment_instructions);
        setContact(row.payment_contact ?? '');
        setSelectedMethods(row.preferred_methods ?? ['bank_transfer']);
        setEnabled(row.is_enabled);
      }
      setLoading(false);
    }
    void load();
    return () => { active = false; };
  }, [ownerId]);

  function toggleMethod(method: string) {
    setSelectedMethods((current) => current.includes(method)
      ? current.filter((item) => item !== method)
      : [...current, method]);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    const clean = instructions.trim();
    if (clean.length < 20 || clean.length > 2000) {
      setError('Enter payment instructions between 20 and 2,000 characters.');
      return;
    }
    if (!selectedMethods.length) {
      setError('Select at least one payment method.');
      return;
    }
    setSaving(true);
    const { error: saveError } = await supabase.from('seller_payment_settings').upsert({
      owner_id: ownerId,
      payment_instructions: clean,
      payment_contact: contact.trim() || null,
      preferred_methods: selectedMethods,
      is_enabled: enabled,
    }, { onConflict: 'owner_id' });
    if (saveError) setError(saveError.message);
    else setNotice(enabled
      ? 'Your payment instructions are saved and will appear on new orders.'
      : 'Your payment instructions are saved but disabled. Buyers cannot place new orders with your store until you enable them.');
    setSaving(false);
  }

  if (loading) return <div className="mt-8 rounded-2xl bg-white p-8 text-sm text-[#777]">Loading your payment settings…</div>;

  return (
    <form onSubmit={(event) => void save(event)} className="mt-8 max-w-4xl rounded-2xl border border-black/[.05] bg-white p-5 shadow-sm sm:p-8">
      <p className="text-[10px] font-extrabold tracking-[.18em] text-[#D71920]">SELLER DIRECT PAYMENTS</p>
      <h2 className="mt-2 text-2xl font-black tracking-tight">How customers pay you</h2>
      <p className="mt-2 max-w-2xl text-xs leading-6 text-[#777]">Mercova does not collect the product payment. Buyers receive these instructions on each new order and pay you directly. Keep the details accurate and use a business account where possible.</p>
      <label className="mt-7 block text-xs font-bold">Payment instructions <span className="font-normal text-[#888]">(20–2,000 characters)</span>
        <textarea required minLength={20} maxLength={2000} rows={6} value={instructions} onChange={(event) => setInstructions(event.target.value)} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm font-normal leading-6 outline-none focus:border-[#D71920]" placeholder="For bank transfer, enter your bank name, account name, account number and any instructions the buyer should follow. For other methods, explain clearly how payment is collected." />
      </label>
      <label className="mt-4 block text-xs font-bold">Payment contact (optional)<input maxLength={80} value={contact} onChange={(event) => setContact(event.target.value)} className="mt-2 w-full max-w-md rounded-xl border border-black/10 px-4 py-3 text-sm font-normal outline-none focus:border-[#D71920]" placeholder="Phone or WhatsApp number for payment questions" /></label>
      <div className="mt-7">
        <p className="text-xs font-extrabold">Payment methods you accept</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">{methods.map((method) => <label key={method.id} className={'flex cursor-pointer gap-3 rounded-xl border p-4 transition ' + (selectedMethods.includes(method.id) ? 'border-[#D71920] bg-red-50/50' : 'border-black/10 hover:border-black/25')}>
          <input type="checkbox" checked={selectedMethods.includes(method.id)} onChange={() => toggleMethod(method.id)} className="mt-0.5 accent-[#D71920]" />
          <span><span className="block text-xs font-extrabold">{method.label}</span><span className="mt-1 block text-[10px] leading-5 text-[#888]">{method.hint}</span></span>
        </label>)}</div>
      </div>
      <label className="mt-7 flex items-start gap-3 rounded-xl bg-[#f7f7f8] p-4">
        <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} className="mt-0.5 accent-[#D71920]" />
        <span><span className="block text-xs font-extrabold">Enable direct payments for new orders</span><span className="mt-1 block text-[10px] leading-5 text-[#777]">When enabled, customers can place orders and receive these instructions. Existing orders keep the instructions saved at the time they were created.</span></span>
      </label>
      {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 px-4 py-3 text-xs leading-5 text-red-700">{error}</p>}
      {notice && <p role="status" className="mt-5 rounded-xl bg-green-50 px-4 py-3 text-xs leading-5 text-green-800">{notice}</p>}
      <button disabled={saving} className="mt-6 rounded-full bg-[#D71920] px-7 py-3.5 text-xs font-bold text-white disabled:opacity-50">{saving ? 'Saving payment settings…' : 'Save payment settings'}</button>
      <p className="mt-4 text-[10px] leading-5 text-[#999]">Mercova records buyer payment reports and your confirmation. It does not verify bank transactions automatically or hold funds between buyers and sellers.</p>
    </form>
  );
}
