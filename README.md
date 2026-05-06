# New Point — Server Base

Backend base para o sistema de ponto com:

- login de funcionário por matrícula + PIN
- login admin
- autorização simples de dispositivo
- registro de ponto com geofence
- solicitações de ajuste
- painel admin básico para testes

## Requisitos

- Node.js 22+
- PostgreSQL
- npm

## Como rodar

```bash
cd server
npm install
cp .env.example .env
npm run db:generate
npm run db:push
npm run db:seed
npm run dev
```

Servidor padrão:
- `http://localhost:3333`

## Credenciais iniciais

### Admin
- email: `admin@newpoint.local`
- senha: `123456`

### Funcionário
- matrícula: `1001`
- PIN: `1234`

## Fluxo de teste sugerido

1. Faça login admin em `POST /api/admin/auth/login`
2. Faça login do funcionário em `POST /api/employee/auth/pin`
3. Consulte o dia em `GET /api/employee/today`
4. Registre entrada em `POST /api/employee/time-records`
5. Liste registros em `GET /api/admin/time-records`
6. Crie um ajuste em `POST /api/employee/adjustment-requests`

## Observações

- o primeiro dispositivo do funcionário é autorizado automaticamente
- um segundo dispositivo entra como pendente até aprovação do admin
- pontos fora do raio permitido entram como `PENDING`


## Prisma 7

Este projeto usa Prisma 7. O `DATABASE_URL` fica em `prisma.config.ts`, não no bloco `datasource` do `schema.prisma`.


## Admin devices v4
- Novo endpoint DELETE /admin/devices/:id/reject para recusar dispositivo pendente.


## Devices v5
- Lista pendente retorna apenas o último dispositivo de cada funcionário.
- Autorização/recusa de dispositivo com validação de company e tratamento de erro.
- Ao autorizar, remove pendências antigas do mesmo funcionário.


## Fix v7
- Removida rota duplicada GET /admin/employees/:id/month-sheet de admin.routes.ts.
- A rota única continua em time-records.routes.ts.


## Folha e extras v9
- Novo endpoint PUT /admin/time-records/:id para edição manual do ponto pelo admin.
- Horas extras mensais calculadas por registro antes/depois do horário da escala.


## Admin day sheet v10
- Novo endpoint PUT /admin/employees/:id/day-sheet para ajustar a folha diária completa do funcionário.


## Fix timezone v11
- Corrigido o agrupamento da folha mensal para usar a data local em vez de toISOString().
- Isso impede que entrada noturna apareça no dia seguinte na edição/manual da folha.


## Overnight month sheet fix v12
- Corrigido cálculo de horas do mês para turnos noturnos.
- A folha agora ancora registros da madrugada no dia de início da jornada.
- Ajuste diário manual passa a gravar intervalo e saída no dia seguinte quando a escala atravessa meia-noite.


## Fix fetchEnd v13
- Corrigido erro ReferenceError: fetchEnd is not defined em syncAutomaticBreakRecords e getTodaySummary.
- Ajustado cálculo/busca do expediente atual para cobrir turnos noturnos e intervalo automático após meia-noite.


## Summary and monthly hours fix v14
- Corrigido resumo do expediente atual para turnos noturnos.
- Corrigido acúmulo de horas do mês e parada da contagem após CLOCK_OUT.
