/**
 * Imagem de divulgação de cada empreendimento (cabeçalho do template do WhatsApp).
 * Uma por empreendimento, em STORAGE_DIR/imagens/<id>.jpg|png. Só entra na mensagem se o template aprovado
 * pela Meta tiver cabeçalho de imagem.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getPrisma } from '../db/client';
import { AMBIENTE } from '../servidor/ambiente';
import { invalido, naoEncontrado } from '../servidor/http';
import { registrarAlteracao } from './atividades';

const PASTA = path.join(AMBIENTE.storageDir, 'imagens');
/** Limite da Meta para imagens. */
export const MAX_IMAGEM_BYTES = 5 * 1024 * 1024;
const TIPOS = { jpg: 'image/jpeg', png: 'image/png' } as const;
type Ext = keyof typeof TIPOS;

/** Pelo conteúdo do arquivo, nunca pelo nome enviado. */
function extensaoDe(b: Buffer): Ext | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  return null;
}

export function imagemDoEmpreendimento(id: string): { caminho: string; tipo: string } | null {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  for (const ext of Object.keys(TIPOS) as Ext[]) {
    const caminho = path.join(PASTA, `${id}.${ext}`);
    if (fs.existsSync(caminho)) return { caminho, tipo: TIPOS[ext] };
  }
  return null;
}

export function gravarImagem(id: string, conteudo: Buffer) {
  const ext = extensaoDe(conteudo);
  if (!ext) throw invalido('Envie uma imagem JPG ou PNG.');
  if (conteudo.length > MAX_IMAGEM_BYTES) throw invalido('A imagem deve ter até 5 MB.');
  fs.mkdirSync(PASTA, { recursive: true });
  const anterior = imagemDoEmpreendimento(id);
  const destino = path.join(PASTA, `${id}.${ext}`);
  fs.writeFileSync(destino, conteudo);
  if (anterior && anterior.caminho !== destino) fs.rmSync(anterior.caminho, { force: true });
}

async function nomeDe(id: string) {
  const e = await getPrisma().empreendimento.findUnique({ where: { id }, select: { nome: true } });
  if (!e) throw naoEncontrado('Empreendimento');
  return e.nome;
}

export async function salvarImagem(id: string, conteudo: Buffer, usuario: { id: string; nome: string }) {
  const nome = await nomeDe(id);
  gravarImagem(id, conteudo);
  await registrarAlteracao({ usuario, corretorId: null, acao: 'imagem_atualizada', entidade: 'empreendimento', entidadeId: id, titulo: 'Imagem do empreendimento atualizada', descricao: nome, evento: 'empreendimento' });
}

export async function removerImagem(id: string, usuario: { id: string; nome: string }) {
  const nome = await nomeDe(id);
  const a = imagemDoEmpreendimento(id);
  if (!a) return;
  fs.rmSync(a.caminho, { force: true });
  await registrarAlteracao({ usuario, corretorId: null, acao: 'imagem_removida', entidade: 'empreendimento', entidadeId: id, titulo: 'Imagem do empreendimento removida', descricao: nome, evento: 'empreendimento' });
}
