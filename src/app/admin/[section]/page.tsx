import { AdminRouter } from "../_components/AdminRouter";
import { ADMIN_SECTIONS } from "../_components/admin-sections";

/** Any other /admin/<name> is a 404. */
export const dynamicParams = false;
export const generateStaticParams = () => ADMIN_SECTIONS.map((section) => ({ section }));

export default function Page() {
  return <AdminRouter />;
}
