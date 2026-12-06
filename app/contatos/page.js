import KanbanBoard from "@/components/KanbanBoard";
import { redirect } from "next/navigation";
import { getCurrentUser, podeAcessarPagina, paginasVisiveis } from "@/lib/session";

// Título, busca, filtros e ações agora vivem todos numa linha só dentro do
// KanbanBoard — nada de header separado aqui, pra não gastar altura à toa.
export default async function ContatosPage() {
  const user = await getCurrentUser();
  if (!podeAcessarPagina(user, "contatos")) {
    // Contatos é a tela inicial: quem não tem acesso vai para a primeira página liberada.
    const primeira = paginasVisiveis(user)?.[0];
    if (primeira) redirect(`/${primeira}`);
    return <div className="p-6 text-sm text-slate-500">Você não tem acesso a esta página.</div>;
  }
  return (
    <div className="flex flex-col flex-1 min-h-0">
      <KanbanBoard />
    </div>
  );
}
