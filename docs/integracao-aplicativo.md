# Integração da Lojinha com o aplicativo

O aplicativo deve abrir a Lojinha para o entregador conectado, substituindo os campos pelos dados reais desse entregador:

```text
https://lojinha-pontos.vercel.app/login?uuid={UUID}&cpf={CPF}&cnpj={CNPJ}&cidade={CIDADE}&nome={NOME}
```

- `uuid` deve ser o mesmo UUID da coluna `id_da_pessoa_entregadora` da planilha importada. A comparação de UUID ignora maiúsculas/minúsculas.
- Envie CPF e CNPJ válidos, preferencialmente apenas com números. Não envie chaves literais como `{CPF}`.
- Codifique os valores da URL (por exemplo, com `URLSearchParams`), sobretudo cidade e nome.
- `cidade` é necessária quando ainda não existe cadastro com cidade na Lojinha; a cidade deve estar habilitada pelo administrador. `nome` é opcional, mas recomendado para novos cadastros.
- Se CPF, CNPJ e UUID apontarem para cadastros diferentes, a Lojinha recusa o acesso; não há mesclagem automática de contas.
- As importações pelo painel usam o UUID da planilha e não dependem da planilha ou da guia de conciliação de CNPJ. Documentos já vinculados não são apagados pela importação.

**Segurança:** os dados na URL não comprovam quem está acessando. Uma pessoa que conheça ou obtenha esses identificadores pode tentar se passar pelo entregador; URLs também podem ficar em históricos e registros de acesso. O fato de o link aparecer apenas dentro do aplicativo não impede a reprodução fora dele. A integração assinada, quando o servidor do aplicativo puder implementá-la, é a alternativa recomendada.
