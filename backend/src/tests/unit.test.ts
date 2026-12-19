/** Testes unitários (sem banco): normalização e datas. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chaveEstavel, normalizarEmail, normalizarMdvop, normalizarNome, normalizarTelefone } from '../db/normalize';
import { diaUtc, formatarDataHora, horaParaTime, parseDataHoraPortal, partesLocais } from '../lib/time';

describe('normalização', () => {
  it('MDVOP', () => {
    assert.equal(normalizarMdvop('MDVOP-123456'), 'MDVOP-123456');
    assert.equal(normalizarMdvop(' mdvop 123456 '), 'MDVOP-123456');
    assert.equal(normalizarMdvop('mdvop123456'), 'MDVOP-123456');
    assert.equal(normalizarMdvop('MDVOP-12'), null);
    assert.equal(normalizarMdvop('OUTRO-123456'), null);
    assert.equal(normalizarMdvop(null), null);
  });

  it('telefone → E.164', () => {
    assert.equal(normalizarTelefone('(81) 90000-0001'), '+5581900000001');
    assert.equal(normalizarTelefone('55 81 90000-0001'), '+5581900000001');
    assert.equal(normalizarTelefone('081 3000-0001'), '+558130000001');
    assert.equal(normalizarTelefone('+1 202 555 0100'), '+12025550100');
    assert.equal(normalizarTelefone('123'), null);
  });

  it('nome e e-mail', () => {
    assert.equal(normalizarNome('  Casa Jardins — Recife! '), 'casa jardins recife');
    assert.equal(normalizarNome('ÁGUA  Viva'), 'agua viva');
    assert.equal(normalizarEmail(' Teste@Example.COM '), 'teste@example.com');
    assert.equal(normalizarEmail('invalido'), null);
  });

  it('chave estável é determinística', () => {
    assert.equal(chaveEstavel('a', 1, null), chaveEstavel('a', 1, undefined));
    assert.notEqual(chaveEstavel('a', 1), chaveEstavel('a', 2));
    assert.match(chaveEstavel('x'), /^[0-9a-f]{64}$/);
  });
});

describe('datas (UTC ↔ America/Sao_Paulo)', () => {
  it('formata instante UTC em horário de Brasília', () => {
    assert.equal(formatarDataHora(new Date('2026-11-25T14:30:00Z')), '25/11/2026 11:30:00');
  });

  it('interpreta data do portal (horário de Brasília) como UTC', () => {
    assert.equal(parseDataHoraPortal('28/11/2026 09:13')?.toISOString(), '2026-11-28T12:13:00.000Z');
    assert.equal(parseDataHoraPortal('inválido'), null);
  });

  it('partes locais para agendamento', () => {
    // 2026-11-29T02:30Z = sábado 28/11 23:30 em São Paulo
    const p = partesLocais(new Date('2026-11-29T02:30:00Z'));
    assert.deepEqual(p, { data: '2026-11-28', diaSemana: 6, minutosDoDia: 23 * 60 + 30 });
  });

  it('hora HH:MM e dia UTC', () => {
    assert.equal(horaParaTime('08:30').toISOString(), '1970-01-01T08:30:00.000Z');
    assert.throws(() => horaParaTime('25:00'));
    assert.equal(diaUtc(new Date('2026-11-25T23:59:59Z')).toISOString(), '2026-11-25T00:00:00.000Z');
  });
});
