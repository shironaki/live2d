using System.IO;
using System.Text.Json;

namespace AiLivingCharacter.Windows;

/// <summary>
/// Persists non-sensitive window geometry and character UI state only.
/// Never writes tokens, camera frames, or microphone samples to disk or logs.
/// </summary>
public sealed class HostStateStore
{
    public double Left { get; set; } = 120;
    public double Top { get; set; } = 120;
    public double Width { get; set; } = 460;
    public double Height { get; set; } = 760;
    public double Scale { get; set; } = 1.0;
    public string Expression { get; set; } = "neutral";
    public bool IdleEnabled { get; set; } = true;
    public bool ClickThrough { get; set; } = false;

    private static string GetStatePath()
    {
        var appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        var dir = Path.Combine(appData, "AiLivingCharacter");
        Directory.CreateDirectory(dir);
        return Path.Combine(dir, "window-state.json");
    }

    public static HostStateStore Load()
    {
        var path = GetStatePath();
        if (!File.Exists(path)) return new HostStateStore();
        try
        {
            var json = File.ReadAllText(path);
            return JsonSerializer.Deserialize<HostStateStore>(json) ?? new HostStateStore();
        }
        catch
        {
            return new HostStateStore();
        }
    }

    public void Save()
    {
        var path = GetStatePath();
        var json = JsonSerializer.Serialize(this, new JsonSerializerOptions { WriteIndented = true });
        File.WriteAllText(path, json);
    }
}
