const express = require("express");
const { Usuario, Tcc } = require("../database/models");
const { adminMiddleware, superAdminMiddleware } = require("../middleware/auth");

const router = express.Router();

// Proprietário do sistema: o único que pode criar/remover outros Super Admins.
// Pode ser trocado definindo OWNER_EMAIL nas variáveis de ambiente.
const OWNER_EMAIL = (process.env.OWNER_EMAIL || "admin@ceep.com").toLowerCase();

// Confere no banco (e não só no token) se quem fez a requisição é o proprietário
async function solicitanteEhDono(req) {
  const eu = await Usuario.findById(req.user.id);
  return !!eu && eu.role === "super_admin" && eu.email.toLowerCase() === OWNER_EMAIL;
}

router.get("/stats", adminMiddleware, async (req, res) => {
  const tccs = await Tcc.find();
  const usuarios = await Usuario.find();

  const totalDownloads = tccs.reduce((sum, t) => sum + (t.downloads || 0), 0);
  const totalVisualizacoes = tccs.reduce((sum, t) => sum + (t.visualizacoes || 0), 0);

  const porCurso = tccs.reduce((acc, t) => {
    acc[t.curso] = (acc[t.curso] || 0) + 1;
    return acc;
  }, {});

  res.json({
    totalTccs: tccs.length,
    totalUsuarios: usuarios.length,
    totalDownloads,
    totalVisualizacoes,
    porCurso: Object.entries(porCurso).map(([curso, count]) => ({ curso, count })),
  });
});

router.get("/usuarios", adminMiddleware, async (req, res) => {
  const usuarios = await Usuario.find().select("-senha_hash");
  res.json(usuarios);
});

// Buscar um usuário pelo ID (visualização de perfil pelo admin)
router.get("/usuarios/:id", adminMiddleware, async (req, res) => {
  const usuario = await Usuario.findById(req.params.id).select("-senha_hash");
  if (!usuario) return res.status(404).json({ error: "Usuário não encontrado." });
  res.json(usuario);
});

router.put("/usuarios/:id/role", superAdminMiddleware, async (req, res) => {
  try {
    const { role } = req.body;
    if (!["admin", "user", "super_admin"].includes(role))
      return res.status(400).json({ error: "Role inválido." });

    const alvo = await Usuario.findById(req.params.id);
    if (!alvo) return res.status(404).json({ error: "Usuário não encontrado." });

    // O proprietário nunca pode ser alterado por ninguém
    if (alvo.email.toLowerCase() === OWNER_EMAIL)
      return res.status(403).json({ error: "Não é possível alterar o proprietário do sistema." });

    // Promover a Super Admin ou rebaixar um Super Admin: só o proprietário
    const mexeEmSuperAdmin = role === "super_admin" || alvo.role === "super_admin";
    if (mexeEmSuperAdmin && !(await solicitanteEhDono(req)))
      return res.status(403).json({
        error: "Somente o proprietário do sistema pode promover ou rebaixar Super Admins.",
      });

    // Só um Admin pode virar Super Admin (nada de pular de usuário comum direto)
    if (role === "super_admin" && alvo.role !== "admin")
      return res.status(400).json({ error: "Promova o usuário a Admin antes de torná-lo Super Admin." });

    // Um Super Admin rebaixado volta para Admin (não direto para usuário comum)
    if (alvo.role === "super_admin" && role !== "admin")
      return res.status(400).json({ error: "Um Super Admin só pode ser rebaixado para Admin." });

    alvo.role = role;
    await alvo.save();
    res.json({ message: "Role atualizado." });
  } catch (err) {
    console.error("Erro ao alterar role:", err);
    res.status(500).json({ error: "Erro interno ao alterar o nível de acesso." });
  }
});

router.put("/usuarios/:id/nome", adminMiddleware, async (req, res) => {
  try {
    const nome = (req.body.nome || "").trim();
    if (!nome) return res.status(400).json({ error: "Nome obrigatório." });

    const alvo = await Usuario.findById(req.params.id);
    if (!alvo) return res.status(404).json({ error: "Usuário não encontrado." });

    const ehEu = String(req.params.id) === String(req.user.id);

    // Qualquer admin pode mudar o próprio nome. Mudar o nome de OUTRA pessoa
    // é só para Super Admin, e o proprietário nunca pode ser alterado por outros.
    if (!ehEu) {
      if (req.user.role !== "super_admin")
        return res.status(403).json({ error: "Somente Super Admins podem alterar o nome de outros usuários." });
      if (alvo.email.toLowerCase() === OWNER_EMAIL)
        return res.status(403).json({ error: "Não é possível alterar o proprietário do sistema." });
    }

    alvo.nome = nome;
    await alvo.save();
    res.json({ message: "Nome atualizado." });
  } catch (err) {
    console.error("Erro ao alterar nome:", err);
    res.status(500).json({ error: "Erro interno ao alterar o nome." });
  }
});

router.delete("/usuarios/:id", superAdminMiddleware, async (req, res) => {
  const alvo = await Usuario.findById(req.params.id);
  if (!alvo) return res.status(404).json({ error: "Usuário não encontrado." });
  if (alvo.role === "super_admin")
    return res.status(403).json({ error: "Não é possível remover um Super Admin." });
  if (req.params.id === req.user.id)
    return res.status(403).json({ error: "Você não pode se deletar." });

  await Usuario.findByIdAndDelete(req.params.id);
  res.json({ message: "Usuário removido." });
});

module.exports = router;