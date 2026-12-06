using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Windows.Forms;

namespace SizzleArchive;

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        Application.Run(new ArchiveForm());
    }
}

public sealed class ArchiveForm : Form
{
    private readonly TextBox password = new() { UseSystemPasswordChar = true, Dock = DockStyle.Top };
    private readonly Button open = new() { Text = "Open encrypted archive", Dock = DockStyle.Top, Height = 42 };
    private readonly Label info = new() { Text = "Enter the archive password, then choose the downloaded Sizzle archive. The decrypted file contains private records; save it somewhere secure.", Dock = DockStyle.Top, Height = 68 };

    public ArchiveForm()
    {
        Text = "Sizzle Archive Reader"; Width = 520; Height = 220;
        var panel = new Panel { Dock = DockStyle.Fill, Padding = new Padding(18) };
        panel.Controls.Add(open); panel.Controls.Add(password); panel.Controls.Add(info); Controls.Add(panel);
        open.Click += OpenArchive;
    }

    private void OpenArchive(object? sender, EventArgs e)
    {
        using var source = new OpenFileDialog { Filter = "Sizzle archive|*.sizzle-archive", Title = "Choose encrypted archive" };
        if (source.ShowDialog(this) != DialogResult.OK) return;
        try
        {
            var plaintext = ArchiveReader.Decrypt(File.ReadAllBytes(source.FileName), password.Text);
            using var destination = new SaveFileDialog { Filter = "JSON document|*.json", FileName = "sizzle-order-records.json", OverwritePrompt = true };
            if (destination.ShowDialog(this) == DialogResult.OK) { File.WriteAllBytes(destination.FileName, plaintext); MessageBox.Show(this, "Archive decrypted. Keep the saved file private.", "Sizzle"); }
            CryptographicOperations.ZeroMemory(plaintext);
        }
        catch (Exception ex) when (ex is CryptographicException or FormatException or InvalidDataException or JsonException or IOException or UnauthorizedAccessException or KeyNotFoundException or InvalidOperationException or ArgumentException)
        { MessageBox.Show(this, "The archive could not be opened. Check the password and file.", "Sizzle", MessageBoxButtons.OK, MessageBoxIcon.Error); }
        finally { password.Clear(); }
    }
}

public static class ArchiveReader
{
    public static byte[] Decrypt(byte[] file, string password)
    {
            if (file.Length > 100_000_000) throw new InvalidDataException("Archive is too large.");
            using var document = JsonDocument.Parse(file);
            var root = document.RootElement;
            if (root.GetProperty("format").GetString() != "sizzle-encrypted-archive-v1" || root.GetProperty("kdf").GetString() != "PBKDF2-SHA256" || root.GetProperty("iterations").GetInt32() != 600_000) throw new InvalidDataException("Unsupported archive format.");
            var salt = Convert.FromBase64String(root.GetProperty("salt").GetString()!);
            var iv = Convert.FromBase64String(root.GetProperty("iv").GetString()!);
            var data = Convert.FromBase64String(root.GetProperty("ciphertext").GetString()!);
            if (salt.Length != 16 || iv.Length != 12 || data.Length < 16) throw new InvalidDataException("Invalid archive.");
            var key = Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(password), salt, 600_000, HashAlgorithmName.SHA256, 32);
            var plaintext = new byte[data.Length - 16];
            try { using var aes = new AesGcm(key, 16); aes.Decrypt(iv, data.AsSpan(0, data.Length - 16), data.AsSpan(data.Length - 16), plaintext); }
            finally { CryptographicOperations.ZeroMemory(key); }
            using var parsed = JsonDocument.Parse(plaintext);
            if (parsed.RootElement.GetProperty("format").GetString() != "sizzle-order-archive-v1") throw new InvalidDataException("Invalid archive contents.");
            return plaintext;
    }
}
