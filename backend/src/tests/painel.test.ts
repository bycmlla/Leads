/** Testes unitários do painel (sem banco e sem rede). */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { linhasDoTsv } from '../books/extrator';
import { cifrar, conferirSenha, decifrar, hashSenha } from '../servidor/cripto';
import { nomeSeguro } from '../servicos/empreendimentos';
import { foraDoHorario } from '../servicos/horarios';
import { preencher } from '../servicos/mensagens';
import { diaLocal, inicioDoDia, saudacao } from '../servicos/tempo';
import { parametrosDaMensagem } from '../servicos/whatsapp';

describe('horários (America/Bahia, UTC-3)', () => {
  const dias = Array.from({ length: 7 }, (_, dia) => ({ dia, ativo: dia !== 0, janelas: [{ inicio: '08:00', fim: '12:00' }, { inicio: '14:00', fim: '20:00' }] }));
  const h = { fusoHorario: 'America/Bahia', funcionamento24h: false, dias, feriasInicio: null, feriasFim: null };
  it('janelas, intervalo e dia desligado', () => {
    assert.equal(foraDoHorario(h, new Date('2026-12-18T11:00:00Z')), false); // sexta 08:00
    assert.equal(foraDoHorario(h, new Date('2026-12-18T10:59:00Z')), true);
    assert.equal(foraDoHorario(h, new Date('2026-12-18T16:00:00Z')), true); // 13:00, intervalo
    assert.equal(foraDoHorario(h, new Date('2026-12-18T23:00:00Z')), true); // 20:00, fim exclusivo
    assert.equal(foraDoHorario(h, new Date('2026-12-20T13:00:00Z')), true); // domingo
  });
  it('24h e férias (férias prevalecem)', () => {
    assert.equal(foraDoHorario({ ...h, funcionamento24h: true }, new Date('2026-12-20T05:00:00Z')), false);
    assert.equal(foraDoHorario({ ...h, funcionamento24h: true, feriasInicio: '2026-12-20', feriasFim: '2026-12-21' }, new Date('2026-12-20T13:00:00Z')), true);
  });
});

describe('tempo', () => {
  it('dia local e início do dia', () => {
    assert.equal(diaLocal(new Date('2026-12-18T02:30:00Z'), 'America/Bahia'), '2026-12-17');
    assert.equal(inicioDoDia('2026-12-18', 'America/Bahia').toISOString(), '2026-12-18T03:00:00.000Z');
    assert.match(saudacao(new Date('2026-12-18T12:00:00Z'), 'America/Bahia'), /bom dia/i);
  });
});

describe('mensagens', () => {
  it('marca variáveis sem valor e preserva texto desconhecido', () => {
    assert.deepEqual(preencher('{primeiro_nome} {metragem} {x_y}', { primeiro_nome: 'Ana', metragem: null }), { texto: 'Ana [metragem] {x_y}', faltando: ['metragem'] });
  });
  it('recupera os parâmetros do template na ordem', () => {
    assert.deepEqual(parametrosDaMensagem('Bom dia, Ana! (R$ 1+1)', '{saudacao}, {primeiro_nome}! (R$ 1+1)'), ['Bom dia', 'Ana']);
  });
});

describe('segurança', () => {
  it('cifra autenticada amarrada ao corretor e ao tipo', () => {
    const c = cifrar({ senha: 'abc' }, 'c1:PORTAL');
    assert.deepEqual(decifrar(c, 'c1:PORTAL'), { senha: 'abc' });
    assert.throws(() => decifrar(c, 'c2:PORTAL'));
  });
  it('hash de senha', async () => {
    const h = await hashSenha('segredo-1');
    assert.ok(!h.includes('segredo-1'));
    assert.equal(await conferirSenha('segredo-1', h), true);
    assert.equal(await conferirSenha('segredo-2', h), false);
    assert.equal(await conferirSenha('x', null), false);
  });
  it('nome de arquivo do upload', () => {
    assert.equal(nomeSeguro('../../etc/BOOK X.pdf'), 'BOOK X.pdf');
    assert.equal(nomeSeguro('C:\\pasta\\a:b?.pdf'), 'ab.pdf');
    assert.equal(nomeSeguro(Buffer.from('SÃO JOÃO.pdf', 'utf8').toString('latin1')), 'SÃO JOÃO.pdf');
  });
});

describe('OCR no Linux', () => {
  it('agrupa as palavras do TSV em linhas e descarta baixa confiança', () => {
    const tsv = ['level\tpage\tblock\tpar\tline\tword\tleft\ttop\twidth\theight\tconf\ttext', '1\t1\t0\t0\t0\t0\t0\t0\t800\t600\t-1\t', '5\t1\t1\t1\t1\t1\t10\t20\t30\t10\t95\tDois', '5\t1\t1\t1\t1\t2\t45\t18\t50\t14\t90\tquartos', '5\t1\t1\t1\t2\t1\t10\t40\t30\t10\t5\tlixo'].join('\n');
    assert.deepEqual(linhasDoTsv(tsv), { largura: 800, altura: 600, linhas: [{ t: 'Dois quartos', x: 10, y: 18, w: 85, h: 14 }] });
  });
});
