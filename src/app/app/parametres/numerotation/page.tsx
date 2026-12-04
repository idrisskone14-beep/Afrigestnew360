import { redirect } from "next/navigation";

/** Ancienne adresse : la numérotation fait désormais partie de « Personnalisation ». */
export default function NumberingPage() {
  redirect("/app/parametres/personnalisation#numerotation");
}
