import { supabase } from '../lib/supabase';

/** Live uniqueness check for the signed-in supplier. The server normalizes and excludes this supplier. */
export async function isSupplierContactPhoneAvailable(
  phone: string,
  supplierId: string,
  country?: string
): Promise<{ available: boolean; error?: string }> {
  if (!supabase) return { available: false, error: 'Not configured' };
  const raw = phone.trim();
  if (!raw || !supplierId) return { available: false, error: 'Phone number is required' };
  const { data, error } = await supabase.rpc('is_supplier_contact_phone_available', {
    phone_input: raw,
    supplier_id: supplierId,
    country_code: country ?? null,
  });
  if (error) return { available: false, error: error.message };
  return { available: data === true };
}
