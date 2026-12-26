// Windows PowerShell 5.1 compiles this fixed source before reading any input.
// Only a generic credential for this Windows user on this computer is addressed.
using System;
using System.Runtime.InteropServices;

public static class GOdysseyLocalKey {
    private const string Target = "GOdyssey.SteamWebApiKey.Local.v1";
    private const uint Generic = 1;      // CRED_TYPE_GENERIC
    private const uint LocalMachine = 2; // CRED_PERSIST_LOCAL_MACHINE
    private const int NotFound = 1168;
    private const int KeyLength = 32;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Credential {
        public uint Flags, Type;
        public string TargetName;
        public IntPtr Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist, AttributeCount;
        public IntPtr Attributes, TargetAlias;
        public string UserName;
    }

    [DllImport("advapi32.dll", ExactSpelling = true, CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredReadW(string target, uint type, uint flags, out IntPtr credential);

    [DllImport("advapi32.dll", ExactSpelling = true, CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredWriteW(ref Credential credential, uint flags);

    [DllImport("advapi32.dll", ExactSpelling = true, CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredDeleteW(string target, uint type, uint flags);

    [DllImport("advapi32.dll", ExactSpelling = true)]
    private static extern void CredFree(IntPtr credential);

    private static string Checked(string value) {
        if (value == null || value.Length != KeyLength)
            throw new InvalidOperationException();
        foreach (char c in value)
            if (!Uri.IsHexDigit(c)) throw new InvalidOperationException();
        return value;
    }

    public static void Save() {
        string key = Checked(Console.In.ReadToEnd());
        var c = new Credential();
        c.Type = Generic;
        c.TargetName = Target;
        c.UserName = "local";
        c.Persist = LocalMachine;
        c.CredentialBlobSize = KeyLength * 2;
        c.CredentialBlob = Marshal.StringToCoTaskMemUni(key);
        try {
            // CredWriteW replaces the same target without a separate deletion.
            if (!CredWriteW(ref c, 0)) throw new InvalidOperationException();
        } finally {
            Marshal.ZeroFreeCoTaskMemUnicode(c.CredentialBlob);
        }
        Console.Out.Write("OK");
    }

    public static void Read(bool statusOnly) {
        IntPtr entry;
        if (!CredReadW(Target, Generic, 0, out entry)) {
            if (Marshal.GetLastWin32Error() != NotFound) throw new InvalidOperationException();
            Console.Out.Write("MISSING");
            return;
        }
        try {
            var c = (Credential)Marshal.PtrToStructure(entry, typeof(Credential));
            if (c.Persist != LocalMachine || c.Type != Generic || c.TargetName != Target ||
                c.CredentialBlobSize != KeyLength * 2 || c.CredentialBlob == IntPtr.Zero)
                throw new InvalidOperationException();
            // Validate the entire UTF-16 blob before any output. A status query
            // never copies the key to a managed string or the parent process.
            for (int i = 0; i < KeyLength; ++i) {
                char digit = unchecked((char)Marshal.ReadInt16(c.CredentialBlob, i * 2));
                if (!Uri.IsHexDigit(digit)) throw new InvalidOperationException();
            }
            if (statusOnly) Console.Out.Write("PRESENT");
            else Console.Out.Write(Marshal.PtrToStringUni(c.CredentialBlob, KeyLength));
        } finally {
            CredFree(entry);
        }
    }

    public static void Clear() {
        if (!CredDeleteW(Target, Generic, 0) && Marshal.GetLastWin32Error() != NotFound)
            throw new InvalidOperationException();
        Console.Out.Write("OK");
    }
}
